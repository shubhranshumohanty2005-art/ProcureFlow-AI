import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { toast } from 'sonner';
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Mic,
  MicOff,
  Plus,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import { DEFAULT_CATEGORIES, PRIORITIES } from '@shared/constants.ts';
import { formatINR, formatINRCompact, rupeesToPaise } from '@shared/money.ts';
import { api } from '@/lib/api';
import { PageHeader } from '@/components/shared/DataStates';
import { DraggableKpiGrid } from '@/components/shared/DraggableKpiGrid';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label, Textarea } from '@/components/ui/input';
import { cn } from '@/lib/utils';

// Minimal ambient types for browser Web Speech API
interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

interface DepartmentOption {
  id: string;
  name: string;
  code: string;
}

interface ParseResponse {
  title: string;
  category: string;
  priority: (typeof PRIORITIES)[number];
  justification: string;
  neededByDate: string | null;
  source: 'voice' | 'text';
  items: Array<{
    itemName: string;
    category: string;
    quantity: number;
    unit: string;
    estimatedUnitPriceRupees: number;
    estimatedUnitPricePaise: number;
    estimatedTotalPaise: number;
  }>;
  estimatedTotalPaise: number;
  usedAi: boolean;
  model: string;
  warning: string | null;
  requiresHumanConfirmation: true;
}

const formSchema = z.object({
  title: z.string().trim().min(3, 'Enter a concise title').max(200),
  departmentId: z.string().min(1, 'Select a department'),
  category: z.string().trim().min(1, 'Select a category'),
  priority: z.enum(PRIORITIES),
  neededByDate: z.string().optional(),
  justification: z.string().trim().max(1000).optional(),
  items: z
    .array(
      z.object({
        itemName: z.string().trim().min(1, 'Item name required').max(200),
        quantity: z.coerce.number().int().positive('Qty must be ≥ 1').max(1_000_000),
        unit: z.string().trim().min(1).max(32),
        estimatedUnitPriceRupees: z.coerce.number().nonnegative('Price cannot be negative'),
      }),
    )
    .min(1, 'Add at least one line item'),
});

type QuickPrFormValues = z.infer<typeof formSchema>;

export function QuickRequestPage() {
  const qc = useQueryClient();
  const [speechSupported] = useState(() => Boolean(getSpeechRecognitionCtor()));
  const [isListening, setIsListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [rawText, setRawText] = useState('');
  const [inputSource, setInputSource] = useState<'voice' | 'text'>('text');
  const [parsing, setParsing] = useState(false);
  const [submittingMode, setSubmittingMode] = useState<'draft' | 'submit' | null>(null);
  const [parseMeta, setParseMeta] = useState<{
    usedAi: boolean;
    model: string;
    warning: string | null;
  } | null>(null);
  const [createdPr, setCreatedPr] = useState<{ id?: string; prNumber?: string; status?: string } | null>(null);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  const departmentsQuery = useQuery({
    queryKey: ['org', 'departments'],
    queryFn: () => api.get<DepartmentOption[]>('/org/departments'),
  });

  const form = useForm<QuickPrFormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      title: '',
      departmentId: '',
      category: DEFAULT_CATEGORIES[0],
      priority: 'medium',
      neededByDate: '',
      justification: '',
      items: [{ itemName: '', quantity: 1, unit: 'units', estimatedUnitPriceRupees: 0 }],
    },
  });

  const { fields, append, remove, replace } = useFieldArray({
    control: form.control,
    name: 'items',
  });

  // Pre-select first department once loaded
  useEffect(() => {
    const firstDept = departmentsQuery.data?.[0];
    if (firstDept && !form.getValues('departmentId')) {
      form.setValue('departmentId', firstDept.id);
    }
  }, [departmentsQuery.data, form]);

  // Clean up speech recognition on unmount
  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
    };
  }, []);

  function toggleListening() {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      toast.error('Speech recognition is not supported in this browser. Paste or type text instead.');
      return;
    }

    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      setInterimTranscript('');
      return;
    }

    const recognition = new Ctor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'en-IN';

    recognition.onresult = (event) => {
      let finalChunk = '';
      let interimChunk = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const transcript = res?.[0]?.transcript ?? '';
        if (res?.isFinal) finalChunk += transcript;
        else interimChunk += transcript;
      }
      if (finalChunk.trim()) {
        setRawText((prev) => `${prev ? `${prev.trim()} ` : ''}${finalChunk.trim()}`);
        setInputSource('voice');
      }
      setInterimTranscript(interimChunk);
    };

    recognition.onerror = (event) => {
      if (event.error !== 'aborted') {
        toast.error(`Microphone error: ${event.error}`);
      }
      setIsListening(false);
      setInterimTranscript('');
    };

    recognition.onend = () => {
      setIsListening(false);
      setInterimTranscript('');
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
      setIsListening(true);
      setInputSource('voice');
    } catch {
      toast.error('Could not start microphone capture.');
    }
  }

  async function handleParse() {
    const trimmed = rawText.trim();
    if (trimmed.length < 3) {
      toast.error('Speak or type a purchase request description first.');
      return;
    }
    setParsing(true);
    setCreatedPr(null);
    try {
      const parsed = await api.post<ParseResponse>('/channels/quick-request/parse', {
        text: trimmed,
        source: inputSource,
      });

      const validCategory = DEFAULT_CATEGORIES.includes(
        parsed.category as (typeof DEFAULT_CATEGORIES)[number],
      )
        ? parsed.category
        : DEFAULT_CATEGORIES[0];

      form.setValue('title', parsed.title, { shouldValidate: true });
      form.setValue('category', validCategory, { shouldValidate: true });
      form.setValue('priority', parsed.priority, { shouldValidate: true });
      form.setValue('justification', parsed.justification, { shouldValidate: true });
      form.setValue('neededByDate', parsed.neededByDate ?? '', { shouldValidate: true });
      replace(
        parsed.items.map((item) => ({
          itemName: item.itemName,
          quantity: item.quantity,
          unit: item.unit || 'units',
          estimatedUnitPriceRupees: item.estimatedUnitPriceRupees,
        })),
      );

      setParseMeta({
        usedAi: parsed.usedAi,
        model: parsed.model,
        warning: parsed.warning,
      });

      toast.success(
        parsed.usedAi
          ? 'Draft pre-filled by Workers AI. Please review before submitting.'
          : 'Draft pre-filled via deterministic parser. Please review before submitting.',
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to parse request');
    } finally {
      setParsing(false);
    }
  }

  async function submitConfirmedPr(values: QuickPrFormValues, submitImmediately: boolean) {
    setSubmittingMode(submitImmediately ? 'submit' : 'draft');
    try {
      const payload = {
        departmentId: values.departmentId,
        category: values.category,
        title: values.title,
        description: values.justification || null,
        justification: values.justification || null,
        priority: values.priority,
        neededByDate: values.neededByDate ? values.neededByDate : null,
        source: inputSource,
        submitImmediately,
        items: values.items.map((item) => ({
          itemName: item.itemName,
          category: values.category,
          quantity: Number(item.quantity),
          unit: item.unit,
          estimatedUnitPricePaise: rupeesToPaise(Number(item.estimatedUnitPriceRupees)),
        })),
      };

      const res = await api.post<{ id?: string; prNumber?: string; status?: string }>(
        '/procurement/requests',
        payload,
      );

      setCreatedPr(res);
      void qc.invalidateQueries({ queryKey: ['requests'] });
      void qc.invalidateQueries({ queryKey: ['procurement'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
      toast.success(
        submitImmediately
          ? 'Purchase request submitted for approval!'
          : 'Purchase request saved as draft!',
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create purchase request');
    } finally {
      setSubmittingMode(null);
    }
  }

  const watchedItems = form.watch('items');
  const totalEstimatedPaise = watchedItems.reduce((sum, item) => {
    const qty = Number(item.quantity) || 0;
    const rupees = Number(item.estimatedUnitPriceRupees) || 0;
    return sum + rupeesToPaise(rupees) * qty;
  }, 0);

  return (
    <MotionConfig reducedMotion="user">
      <div className="space-y-6">
        <PageHeader
          title="Voice & Text Purchase Requests"
          description="Speak naturally or paste an email/message. We extract structured line items for your explicit review — never auto-submitted."
          badge={
            <Badge variant="brand">
              <Sparkles className="h-3 w-3" />
              Human-in-the-loop AI
            </Badge>
          }
          actions={
            <Button variant="outline" size="sm" asChild>
              <Link to="/requests">View All Requests</Link>
            </Button>
          }
        />

        {!speechSupported && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-medium">Browser voice input unavailable</p>
              <p className="mt-0.5 opacity-90">
                Your browser does not expose the Web Speech API. You can still type or paste emails,
                WhatsApp messages, or Slack requests below and parse them cleanly.
              </p>
            </div>
          </div>
        )}

        <AnimatePresence>
          {createdPr && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
            >
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>
                  Purchase request{' '}
                  <strong className="font-semibold">
                    {createdPr.prNumber ?? createdPr.id ?? 'created'}
                  </strong>{' '}
                  {createdPr.status ? `(${createdPr.status.replace(/_/g, ' ')})` : 'saved'}.
                </span>
              </div>
              <Button size="sm" variant="success" asChild>
                <Link to="/requests">Open Requests Queue</Link>
              </Button>
            </motion.div>
          )}
        </AnimatePresence>

        <DraggableKpiGrid
          storageKey="pf_kpi_quick_request"
          rowAspect={0.54}
          items={[
            {
              id: 'qr_items',
              label: 'Line Items',
              value: String(watchedItems.length),
              sublabel: 'Ready for review',
              icon: <FileText className="h-4 w-4" />,
              tone: 'brand',
            },
            {
              id: 'qr_total',
              label: 'Estimated Total',
              value: formatINR(totalEstimatedPaise, { decimals: false }),
              sublabel: 'Integer-paise preview',
              icon: <Sparkles className="h-4 w-4" />,
              tone: totalEstimatedPaise > 0 ? 'success' : 'default',
            },
            {
              id: 'qr_source',
              label: 'Input Source',
              value: inputSource === 'voice' ? 'Voice' : 'Text',
              sublabel: speechSupported ? 'Mic & paste supported' : 'Paste / type mode',
              icon: <Mic className="h-4 w-4" />,
              tone: isListening ? 'warning' : 'default',
            },
            {
              id: 'qr_mode',
              label: 'Review Mode',
              value: parseMeta ? (parseMeta.usedAi ? 'AI Parsed' : 'Fallback') : 'Manual',
              sublabel: 'Never auto-submitted',
              icon: <CheckCircle2 className="h-4 w-4" />,
              tone: 'success',
            },
          ]}
        />

        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          {/* Left: Voice & Text Capture Panel */}
          <Card className="xl:col-span-5">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Mic className="h-4 w-4 text-[#4F46E5]" />
                1. Capture Request
              </CardTitle>
              <CardDescription>
                Dictate via microphone or paste any vendor quote / manager message.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              {/* Pulsing Mic Trigger */}
              <div className="flex flex-col items-center justify-center rounded-xl border border-border bg-surface-muted/50 py-7">
                <div className="relative flex h-24 w-24 items-center justify-center">
                  <AnimatePresence>
                    {isListening && (
                      <>
                        <motion.span
                          initial={{ scale: 0.85, opacity: 0.7 }}
                          animate={{ scale: 1.75, opacity: 0 }}
                          transition={{ repeat: Infinity, duration: 1.4, ease: 'easeOut' }}
                          className="absolute inset-0 rounded-full bg-[#4F46E5]/30"
                        />
                        <motion.span
                          initial={{ scale: 0.85, opacity: 0.6 }}
                          animate={{ scale: 1.45, opacity: 0 }}
                          transition={{
                            repeat: Infinity,
                            duration: 1.4,
                            delay: 0.45,
                            ease: 'easeOut',
                          }}
                          className="absolute inset-0 rounded-full bg-rose-500/25"
                        />
                      </>
                    )}
                  </AnimatePresence>

                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.94 }}
                    onClick={toggleListening}
                    aria-label={isListening ? 'Stop voice recording' : 'Start voice recording'}
                    aria-pressed={isListening}
                    className={cn(
                      'relative z-10 flex h-16 w-16 items-center justify-center rounded-full shadow-lg transition-colors cursor-pointer',
                      isListening
                        ? 'bg-rose-600 text-white hover:bg-rose-700'
                        : 'bg-[#4F46E5] text-white hover:bg-[#4338CA]',
                      !speechSupported && 'opacity-60',
                    )}
                  >
                    {isListening ? <MicOff className="h-7 w-7" /> : <Mic className="h-7 w-7" />}
                  </motion.button>
                </div>

                <p className="mt-3 text-xs font-medium text-foreground">
                  {isListening
                    ? 'Listening (en-IN)… speak your request clearly'
                    : speechSupported
                      ? 'Tap microphone to dictate'
                      : 'Voice unavailable — use text box below'}
                </p>
                {interimTranscript && (
                  <p className="mt-1.5 max-w-xs truncate px-3 text-xs italic text-muted">
                    “{interimTranscript}”
                  </p>
                )}
              </div>

              {/* Text / Live Transcript Area */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="quick-request-input">Transcript or pasted text</Label>
                  <Badge variant="outline" className="text-[10px]">
                    Source: {inputSource}
                  </Badge>
                </div>
                <Textarea
                  id="quick-request-input"
                  rows={5}
                  placeholder="Describe items, quantities, rough unit cost in INR, and target date..."
                  value={rawText}
                  onChange={(e) => {
                    setRawText(e.target.value);
                    if (!isListening) setInputSource('text');
                  }}
                />
              </div>

              <div className="flex gap-2 pt-1">
                <Button
                  type="button"
                  className="flex-1"
                  onClick={() => void handleParse()}
                  disabled={parsing || rawText.trim().length < 3}
                >
                  <Wand2 className="h-4 w-4" />
                  {parsing ? 'Parsing request…' : 'Parse with AI'}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setRawText('');
                    setInterimTranscript('');
                    setParseMeta(null);
                  }}
                  disabled={!rawText && !parseMeta}
                >
                  Clear
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Right: Editable Human Confirmation Form */}
          <Card className="xl:col-span-7">
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                    2. Review &amp; Confirm Purchase Request
                  </CardTitle>
                  <CardDescription>
                    Edit any extracted field before creating the draft or submitting for approval.
                  </CardDescription>
                </div>
                {parseMeta && (
                  <Badge variant={parseMeta.usedAi ? 'brand' : 'warning'}>
                    {parseMeta.usedAi ? 'AI Extracted' : 'Deterministic Parser'}
                  </Badge>
                )}
              </div>
            </CardHeader>
            <CardContent>
              {parseMeta?.warning && (
                <div className="mb-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{parseMeta.warning}</span>
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void form.handleSubmit((vals) => submitConfirmedPr(vals, true))(e);
                }}
                className="space-y-4"
              >
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="sm:col-span-2 space-y-1.5">
                    <Label htmlFor="pr-title">Request title</Label>
                    <Input
                      id="pr-title"
                      placeholder="Concise summary of items requested"
                      {...form.register('title')}
                    />
                    {form.formState.errors.title && (
                      <p className="text-[11px] text-rose-600">
                        {form.formState.errors.title.message}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="pr-department">Department</Label>
                    <select
                      id="pr-department"
                      {...form.register('departmentId')}
                      className="flex h-9 w-full rounded-lg border border-border bg-surface px-3 py-1.5 text-sm text-foreground focus:border-[#4F46E5] focus:outline-none focus:ring-2 focus:ring-[#4F46E5]/20"
                    >
                      <option value="">
                        {departmentsQuery.isLoading
                          ? 'Loading departments…'
                          : (departmentsQuery.data?.length ?? 0) === 0
                            ? 'No departments configured'
                            : 'Select department…'}
                      </option>
                      {(departmentsQuery.data ?? []).map((dept) => (
                        <option key={dept.id} value={dept.id}>
                          {dept.name} ({dept.code})
                        </option>
                      ))}
                    </select>
                    {departmentsQuery.isError && (
                      <p className="text-[11px] text-rose-600">
                        Could not load departments from server.
                      </p>
                    )}
                    {!departmentsQuery.isLoading &&
                      !departmentsQuery.isError &&
                      (departmentsQuery.data?.length ?? 0) === 0 && (
                        <p className="text-[11px] text-amber-700 dark:text-amber-400">
                          Ask an admin to create a department in{' '}
                          <Link to="/settings" className="underline font-medium">
                            Settings
                          </Link>{' '}
                          before submitting.
                        </p>
                      )}
                    {form.formState.errors.departmentId && (
                      <p className="text-[11px] text-rose-600">
                        {form.formState.errors.departmentId.message}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="pr-category">Category</Label>
                    <select
                      id="pr-category"
                      {...form.register('category')}
                      className="flex h-9 w-full rounded-lg border border-border bg-surface px-3 py-1.5 text-sm text-foreground focus:border-[#4F46E5] focus:outline-none focus:ring-2 focus:ring-[#4F46E5]/20"
                    >
                      {DEFAULT_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="pr-priority">Priority</Label>
                    <select
                      id="pr-priority"
                      {...form.register('priority')}
                      className="flex h-9 w-full rounded-lg border border-border bg-surface px-3 py-1.5 text-sm text-foreground capitalize focus:border-[#4F46E5] focus:outline-none focus:ring-2 focus:ring-[#4F46E5]/20"
                    >
                      {PRIORITIES.map((p) => (
                        <option key={p} value={p} className="capitalize">
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="pr-needed-by">Needed by date</Label>
                    <Input id="pr-needed-by" type="date" {...form.register('neededByDate')} />
                  </div>
                </div>

                {/* Line Items */}
                <div className="space-y-2.5 pt-2">
                  <div className="flex items-center justify-between">
                    <Label>Line items ({fields.length})</Label>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        append({
                          itemName: '',
                          quantity: 1,
                          unit: 'units',
                          estimatedUnitPriceRupees: 0,
                        })
                      }
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add item
                    </Button>
                  </div>

                  <div className="space-y-2.5">
                    {fields.map((field, index) => {
                      const itemVals = watchedItems[index];
                      const linePaise =
                        rupeesToPaise(Number(itemVals?.estimatedUnitPriceRupees) || 0) *
                        (Number(itemVals?.quantity) || 0);
                      return (
                        <div
                          key={field.id}
                          className="grid grid-cols-12 gap-2 rounded-xl border border-border bg-surface-muted/40 p-3 items-end"
                        >
                          <div className="col-span-12 sm:col-span-5 space-y-1">
                            <Label htmlFor={`item-name-${index}`} className="text-[11px] text-muted">
                              Item name
                            </Label>
                            <Input
                              id={`item-name-${index}`}
                              placeholder="Item description"
                              {...form.register(`items.${index}.itemName`)}
                            />
                          </div>
                          <div className="col-span-4 sm:col-span-2 space-y-1">
                            <Label htmlFor={`item-qty-${index}`} className="text-[11px] text-muted">
                              Qty
                            </Label>
                            <Input
                              id={`item-qty-${index}`}
                              type="number"
                              min={1}
                              {...form.register(`items.${index}.quantity`)}
                            />
                          </div>
                          <div className="col-span-4 sm:col-span-2 space-y-1">
                            <Label htmlFor={`item-unit-${index}`} className="text-[11px] text-muted">
                              Unit
                            </Label>
                            <Input
                              id={`item-unit-${index}`}
                              placeholder="units"
                              {...form.register(`items.${index}.unit`)}
                            />
                          </div>
                          <div className="col-span-4 sm:col-span-2 space-y-1">
                            <Label htmlFor={`item-price-${index}`} className="text-[11px] text-muted">
                              Unit ₹ (INR)
                            </Label>
                            <Input
                              id={`item-price-${index}`}
                              type="number"
                              min={0}
                              step="0.01"
                              {...form.register(`items.${index}.estimatedUnitPriceRupees`)}
                            />
                          </div>
                          <div className="col-span-12 sm:col-span-1 flex sm:flex-col items-center justify-between sm:justify-end gap-1">
                            <span className="text-[11px] font-medium tabular-nums text-muted sm:hidden">
                              Subtotal: {formatINR(linePaise)}
                            </span>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              aria-label="Remove line item"
                              disabled={fields.length <= 1}
                              onClick={() => remove(index)}
                              className="text-muted hover:text-rose-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="pr-justification">Business justification</Label>
                  <Textarea
                    id="pr-justification"
                    rows={2}
                    placeholder="Why is this purchase needed?"
                    {...form.register('justification')}
                  />
                </div>

                {/* Summary Bar & Actions */}
                <div className="flex flex-col gap-3 rounded-xl border border-border bg-surface-muted/60 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-muted">
                      Estimated Total (INR)
                    </p>
                    <div className="flex items-baseline gap-2">
                      <span className="text-xl font-semibold tabular-nums text-foreground">
                        {formatINR(totalEstimatedPaise)}
                      </span>
                      <span className="text-xs text-muted tabular-nums">
                        ({formatINRCompact(totalEstimatedPaise)})
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={submittingMode !== null}
                      onClick={() =>
                        void form.handleSubmit((vals) => submitConfirmedPr(vals, false))()
                      }
                    >
                      {submittingMode === 'draft' ? 'Saving…' : 'Save as Draft'}
                    </Button>
                    <Button type="submit" disabled={submittingMode !== null}>
                      <Send className="h-4 w-4" />
                      {submittingMode === 'submit' ? 'Submitting…' : 'Submit for Approval'}
                    </Button>
                  </div>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>
      </div>
    </MotionConfig>
  );
}
