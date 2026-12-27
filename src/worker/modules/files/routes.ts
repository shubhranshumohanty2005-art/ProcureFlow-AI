import { Hono } from 'hono';
import { eq, and, desc } from 'drizzle-orm';
import { ROLES, type Role } from '@shared/constants.ts';
import type { AppEnv } from '../../env.ts';
import { getDb, schema } from '../../db/client.ts';
import { fail, generateId, nowIso, ok } from '../../lib/http.ts';
import { sha256Hex } from '../../lib/crypto.ts';
import { requireTenant } from '../../middleware/rbac.ts';
import { logAudit } from '../../services/audit.ts';
import {
  MAX_UPLOAD_BYTES,
  StorageError,
  canAccessFileRecord,
  getStorage,
  sanitizeFileName,
  validateUpload,
} from '../../services/storage.ts';

const VALID_ENTITY_TYPES = new Set(['invoice', 'contract', 'quote', 'receipt', 'general']);
const VALID_ROLES = new Set<string>(ROLES);

function parseAllowedRoles(raw: string | null | undefined, defaultRoles: Role[]): Role[] {
  if (!raw?.trim()) return defaultRoles;
  const parts = raw
    .split(',')
    .map((p) => p.trim().toLowerCase())
    .filter((p): p is Role => VALID_ROLES.has(p));
  if (parts.length === 0) return defaultRoles;
  if (!parts.includes('admin')) parts.push('admin');
  return Array.from(new Set(parts));
}

async function sha256BytesHex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export const fileRoutes = new Hono<AppEnv>();

fileRoutes.use('*', requireTenant);

// List files accessible to the caller within their active organization
fileRoutes.get('/', async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const entityType = c.req.query('entityType');
  const entityId = c.req.query('entityId');
  const db = getDb(c.env.DB);

  const conditions = [eq(schema.fileObjects.orgId, tenant.orgId)];
  if (entityType && VALID_ENTITY_TYPES.has(entityType)) {
    conditions.push(eq(schema.fileObjects.entityType, entityType));
  }
  if (entityId) {
    conditions.push(eq(schema.fileObjects.entityId, entityId));
  }

  const rows = await db
    .select()
    .from(schema.fileObjects)
    .where(and(...conditions))
    .orderBy(desc(schema.fileObjects.createdAt))
    .limit(100)
    .all();

  const visible = rows
    .filter((r) =>
      canAccessFileRecord({
        fileOrgId: r.orgId,
        fileUploadedBy: r.uploadedBy,
        allowedRolesJson: r.allowedRolesJson,
        callerOrgId: tenant.orgId,
        callerUserId: user.id,
        callerRole: tenant.role,
      }),
    )
    .map((r) => ({
      id: r.id,
      originalName: r.originalName,
      mimeType: r.mimeType,
      sizeBytes: r.sizeBytes,
      sha256: r.sha256,
      backend: r.backend,
      entityType: r.entityType,
      entityId: r.entityId,
      uploadedBy: r.uploadedBy,
      allowedRoles: JSON.parse(r.allowedRolesJson) as string[],
      createdAt: r.createdAt,
      downloadUrl: `/api/files/${r.id}`,
    }));

  return ok(c, visible);
});

// Upload a private file (multipart/form-data, max 5 MB, validated MIME/extension, KV backend)
fileRoutes.post('/upload', async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;

  const formData = await c.req.formData().catch(() => null);
  if (!formData) {
    return fail(c, 'INVALID_MULTIPART', 'Expected multipart/form-data upload with a "file" field', 400);
  }

  const fileEntry = formData.get('file');
  if (!fileEntry || typeof fileEntry === 'string' || typeof (fileEntry as File).arrayBuffer !== 'function') {
    return fail(c, 'FILE_REQUIRED', 'Missing "file" in form data', 400);
  }

  const file = fileEntry as File;
  if (file.size > MAX_UPLOAD_BYTES) {
    return fail(
      c,
      'FILE_TOO_LARGE',
      `File exceeds maximum allowed size of ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB.`,
      413,
    );
  }

  let safeName: string;
  let normalizedMime: string;
  try {
    const validated = validateUpload({
      fileName: file.name || 'upload.bin',
      contentType: file.type || 'application/octet-stream',
      sizeBytes: file.size,
    });
    safeName = validated.safeName;
    normalizedMime = validated.normalizedMime;
  } catch (err) {
    if (err instanceof StorageError) {
      return fail(c, err.code, err.message, err.status);
    }
    return fail(c, 'INVALID_FILE_TYPE', 'Invalid file upload', 400);
  }

  const rawEntityType = String(formData.get('entityType') ?? 'general').toLowerCase();
  const entityType = VALID_ENTITY_TYPES.has(rawEntityType) ? rawEntityType : 'general';
  const rawEntityId = formData.get('entityId');
  const entityId = rawEntityId ? String(rawEntityId).trim().slice(0, 120) || null : null;

  const defaultRoles: Role[] =
    entityType === 'invoice' || entityType === 'contract'
      ? ['admin', 'finance', 'manager']
      : ['admin', 'finance', 'manager', 'warehouse', 'employee'];
  const allowedRoles = parseAllowedRoles(
    formData.get('allowedRoles') ? String(formData.get('allowedRoles')) : null,
    defaultRoles,
  );

  const bytes = await file.arrayBuffer();
  const digest = await sha256BytesHex(bytes);
  const id = generateId('file');
  const storageKey = `org/${tenant.orgId}/${entityType}/${id}_${safeName}`;
  const storage = getStorage(c.env);

  try {
    await storage.put(storageKey, bytes, normalizedMime);
  } catch (err) {
    if (err instanceof StorageError) {
      return fail(c, err.code, err.message, err.status);
    }
    return fail(c, 'STORAGE_UNAVAILABLE', 'Failed to store uploaded file', 503);
  }

  const createdAt = nowIso();
  const db = getDb(c.env.DB);
  await db.insert(schema.fileObjects).values({
    id,
    orgId: tenant.orgId,
    storageKey,
    backend: storage.backend,
    originalName: safeName,
    mimeType: normalizedMime,
    sizeBytes: bytes.byteLength,
    sha256: digest,
    entityType,
    entityId,
    uploadedBy: user.id,
    allowedRolesJson: JSON.stringify(allowedRoles),
    createdAt,
  });

  await logAudit(c.env.DB, {
    orgId: tenant.orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: tenant.role,
    entityType: 'file',
    entityId: id,
    action: 'file.uploaded',
    summary: `Uploaded private file "${safeName}" (${bytes.byteLength} bytes) to ${storage.backend.toUpperCase()}`,
    metadata: { mimeType: normalizedMime, sizeBytes: bytes.byteLength, sha256: digest, backend: storage.backend },
  });

  return ok(
    c,
    {
      id,
      originalName: safeName,
      mimeType: normalizedMime,
      sizeBytes: bytes.byteLength,
      sha256: digest,
      backend: storage.backend,
      entityType,
      entityId,
      allowedRoles,
      createdAt,
      downloadUrl: `/api/files/${id}`,
    },
    201,
  );
});

// Download a private file — enforces org isolation & role access on EVERY request
fileRoutes.get('/:id', async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const fileId = c.req.param('id');
  const db = getDb(c.env.DB);

  const row = await db
    .select()
    .from(schema.fileObjects)
    .where(eq(schema.fileObjects.id, fileId))
    .get();

  // Do not leak existence across organizations
  if (!row || row.orgId !== tenant.orgId) {
    return fail(c, 'NOT_FOUND', 'File not found', 404);
  }

  if (
    !canAccessFileRecord({
      fileOrgId: row.orgId,
      fileUploadedBy: row.uploadedBy,
      allowedRolesJson: row.allowedRolesJson,
      callerOrgId: tenant.orgId,
      callerUserId: user.id,
      callerRole: tenant.role,
    })
  ) {
    return fail(c, 'FORBIDDEN', 'Your role does not have permission to access this file', 403);
  }

  try {
    const obj = await getStorage(c.env).get(row.storageKey);
    if (!obj) {
      return fail(
        c,
        'FILE_PROPAGATING_OR_MISSING',
        'File is not yet available (KV may still be propagating globally). Please retry in a few seconds.',
        404,
      );
    }

    const safeDownloadName = sanitizeFileName(row.originalName);
    return new Response(obj.body, {
      status: 200,
      headers: {
        'Content-Type': row.mimeType || obj.contentType || 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${safeDownloadName}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
        'X-File-Sha256': row.sha256,
        'X-Storage-Backend': row.backend,
      },
    });
  } catch (err) {
    if (err instanceof StorageError) {
      return fail(c, err.code, err.message, err.status);
    }
    return fail(c, 'STORAGE_UNAVAILABLE', 'Failed to retrieve file', 503);
  }
});

// Delete a private file (admin or original uploader within same org)
fileRoutes.delete('/:id', async (c) => {
  const tenant = c.get('tenant')!;
  const user = c.get('user')!;
  const fileId = c.req.param('id');
  const db = getDb(c.env.DB);

  const row = await db
    .select()
    .from(schema.fileObjects)
    .where(and(eq(schema.fileObjects.id, fileId), eq(schema.fileObjects.orgId, tenant.orgId)))
    .get();

  if (!row) {
    return fail(c, 'NOT_FOUND', 'File not found', 404);
  }

  if (tenant.role !== 'admin' && row.uploadedBy !== user.id) {
    return fail(c, 'FORBIDDEN', 'Only an admin or the uploader can delete this file', 403);
  }

  try {
    await getStorage(c.env).delete(row.storageKey);
  } catch (err) {
    if (err instanceof StorageError) {
      return fail(c, err.code, err.message, err.status);
    }
    return fail(c, 'STORAGE_UNAVAILABLE', 'Failed to delete file from storage', 503);
  }

  await db
    .delete(schema.fileObjects)
    .where(and(eq(schema.fileObjects.id, fileId), eq(schema.fileObjects.orgId, tenant.orgId)));

  await logAudit(c.env.DB, {
    orgId: tenant.orgId,
    actorId: user.id,
    actorName: user.name,
    actorRole: tenant.role,
    entityType: 'file',
    entityId: fileId,
    action: 'file.deleted',
    summary: `Deleted private file "${row.originalName}"`,
    metadata: { sha256Prefix: (await sha256Hex(row.storageKey)).slice(0, 12) },
  });

  return ok(c, { deleted: true, id: fileId });
});
