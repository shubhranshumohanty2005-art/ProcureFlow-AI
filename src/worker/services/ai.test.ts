import { describe, expect, it, vi } from 'vitest';
import { aiInvoiceExtractionSchema } from '@shared/schemas.ts';
import { extractDocumentTextWithAi, runStructuredAi } from './ai.ts';
import type { Env } from '../env.ts';

function makeEnv(ai?: unknown): Env {
  return {
    DB: {} as D1Database,
    AI: ai as Ai,
    ENVIRONMENT: 'test',
    APP_URL: 'https://example.test',
    AI_MODEL_PRIMARY: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    AI_MODEL_FAST: '@cf/meta/llama-3.1-8b-instruct',
    AI_MODEL_VISION: '@cf/meta/llama-3.2-11b-vision-instruct',
  };
}

describe('aiInvoiceExtractionSchema & Workers AI helpers', () => {
  it('accepts null/omitted confidence fields and coerces numeric strings without inventing 0.7', () => {
    const parsed = aiInvoiceExtractionSchema.parse({
      invoiceNumber: 'INV-123',
      vendorName: 'Test Vendor',
      vendorGstin: null,
      invoiceDate: '2026-12-27',
      dueDate: null,
      bankAccountNumber: null,
      bankIfsc: null,
      subtotalRupees: '1,200.00',
      taxRupees: '216.00',
      totalRupees: '₹1,416.00',
      lineItems: [
        {
          description: 'Paper Ream',
          quantity: '4',
          unitPriceRupees: '300',
          taxRatePct: null,
          totalRupees: '1200',
          confidence: null,
        },
      ],
      confidence: {
        invoiceNumber: null,
        vendorName: null,
        dates: null,
        totals: null,
        bankDetails: null,
        overall: null,
      },
    });

    expect(parsed.subtotalRupees).toBe(1200);
    expect(parsed.taxRupees).toBe(216);
    expect(parsed.totalRupees).toBe(1416);
    expect(parsed.lineItems[0]?.taxRatePct).toBe(0);
    expect(parsed.lineItems[0]?.confidence).toBe(0);
    expect(parsed.confidence.invoiceNumber).toBe(0);
    expect(parsed.confidence.overall).toBe(0);
  });

  it('surfaces real schema validation error paths and runtime error messages', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const schemaEnv = makeEnv({
      run: vi.fn(async () => ({ response: JSON.stringify({ invoiceNumber: 123 }) })),
    });
    const schemaRes = await runStructuredAi(schemaEnv, {
      systemPrompt: 'extract',
      userPrompt: 'data',
      schema: aiInvoiceExtractionSchema,
      fallback: () =>
        aiInvoiceExtractionSchema.parse({
          invoiceNumber: null,
          vendorName: null,
          vendorGstin: null,
          invoiceDate: null,
          dueDate: null,
          bankAccountNumber: null,
          bankIfsc: null,
          subtotalRupees: null,
          taxRupees: null,
          totalRupees: null,
        }),
    });
    expect(schemaRes.usedAi).toBe(false);
    expect(schemaRes.warning).toContain('invoiceNumber');

    const failEnv = makeEnv({
      run: vi.fn(async () => {
        throw new Error('Workers AI quota exceeded Bearer secret-token');
      }),
    });
    const failRes = await runStructuredAi(failEnv, {
      systemPrompt: 'extract',
      userPrompt: 'data',
      schema: aiInvoiceExtractionSchema,
      fallback: () =>
        aiInvoiceExtractionSchema.parse({
          invoiceNumber: null,
          vendorName: null,
          vendorGstin: null,
          invoiceDate: null,
          dueDate: null,
          bankAccountNumber: null,
          bankIfsc: null,
          subtotalRupees: null,
          taxRupees: null,
          totalRupees: null,
        }),
    });
    expect(failRes.usedAi).toBe(false);
    expect(failRes.warning).toContain('Workers AI quota exceeded');
    expect(failRes.warning).not.toContain('secret-token');
    errSpy.mockRestore();
  });

  it('extracts PDF text via toMarkdown and image text via vision model', async () => {
    const pdfEnv = makeEnv({
      toMarkdown: vi.fn(async () => ({
        name: 'inv.pdf',
        mimeType: 'application/pdf',
        format: 'markdown',
        data: 'TAX INVOICE\nINV-PDF-1',
      })),
    });
    const pdfRes = await extractDocumentTextWithAi(pdfEnv, {
      bytes: new TextEncoder().encode('%PDF-1.4').slice().buffer,
      mimeType: 'application/pdf',
      fileName: 'inv.pdf',
    });
    expect(pdfRes.usedAi).toBe(true);
    expect(pdfRes.text).toContain('INV-PDF-1');

    const imgEnv = makeEnv({
      run: vi.fn(async () => ({ response: 'TAX INVOICE\nINV-IMG-1' })),
    });
    const imgRes = await extractDocumentTextWithAi(imgEnv, {
      bytes: new Uint8Array([137, 80, 78, 71]).buffer,
      mimeType: 'image/png',
      fileName: 'inv.png',
    });
    expect(imgRes.usedAi).toBe(true);
    expect(imgRes.text).toContain('INV-IMG-1');
  });

  it('fails honestly when AI binding is missing for PDF/image', async () => {
    const res = await extractDocumentTextWithAi(makeEnv(undefined), {
      bytes: new Uint8Array([1, 2, 3]).buffer,
      mimeType: 'application/pdf',
      fileName: 'inv.pdf',
    });
    expect(res.text).toBeNull();
    expect(res.usedAi).toBe(false);
    expect(res.error).toBeTruthy();
  });
});
