import { useEffect, useRef, useState, type FormEvent, type PointerEvent } from 'react';
import { apiClient } from '@/lib/api';

type Point = [number, number];
type Strokes = Point[][];
type Asset = 'STAMP' | 'SIGNATURE';
type Packet = {
  id: string; kind: 'TENANT' | 'LANDLORD'; title: string; version: string; relationship: string;
  documentHash: string; releasedAt: string | null; completedAt: string | null;
  counterpartySignedAt: string | null; agencySignedAt: string | null;
  signer?: 'COUNTERPARTY' | 'AGENCY'; canSign: boolean;
};
type SigningPage = {
  items: Packet[]; next: string | null; assets: Asset[]; agency: boolean; agencyConfigured: boolean; releaseEnabled: boolean;
};
type Option = { id: string; title: string; version: string; kind: Packet['kind'] };
type AssignmentOption = Option & { relationship: string };
type Administration = { assignments: AssignmentOption[]; versions: Option[] };
const field = 'rounded-md border border-gray-400 bg-white px-3 py-2 text-gray-900';
const button = 'rounded-md border border-primary-300 px-3 py-2 font-medium text-primary-700 disabled:opacity-50';
const panel = 'space-y-3 rounded-lg border p-4';
const base = '/agreements/signing';
const time = new Intl.DateTimeFormat('en-KE', {
  dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Africa/Nairobi',
});

export function SignaturePad({ onChange }: { onChange: (value: Strokes) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const strokes = useRef<Strokes>([]);
  const pointer = useRef<number>();
  const [drawing, setDrawing] = useState(false);
  const [hasInk, setHasInk] = useState(false);

  function position(event: PointerEvent<HTMLCanvasElement>): Point {
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
    return [Math.max(0, Math.min(1, (event.clientX - left) / width)), Math.max(0, Math.min(1, (event.clientY - top) / height))];
  }
  function start(event: PointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0 || pointer.current !== undefined || strokes.current.length >= 40) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointer.current = event.pointerId;
    strokes.current.push([position(event)]);
    setDrawing(true);
    onChange([]);
  }
  function move(event: PointerEvent<HTMLCanvasElement>) {
    if (pointer.current !== event.pointerId) return;
    const stroke = strokes.current[strokes.current.length - 1];
    const previous = stroke?.[stroke.length - 1];
    const next = position(event);
    if (!stroke || !previous || stroke.length >= 250 || Math.hypot(next[0] - previous[0], next[1] - previous[1]) < 0.002) return;
    const context = event.currentTarget.getContext('2d');
    if (!context) return;
    const { width, height } = event.currentTarget;
    context.strokeStyle = '#162f55';
    context.lineWidth = 3;
    context.lineCap = 'round';
    context.beginPath();
    context.moveTo(previous[0] * width, previous[1] * height);
    context.lineTo(next[0] * width, next[1] * height);
    context.stroke();
    stroke.push(next);
  }
  function finish(event: PointerEvent<HTMLCanvasElement>) {
    if (pointer.current !== event.pointerId) return;
    pointer.current = undefined;
    setDrawing(false);
    const complete = strokes.current.filter(stroke => stroke.length >= 2);
    strokes.current = complete;
    const valid = complete.some(stroke => stroke.some(([x, y]) => Math.hypot(x - stroke[0]![0], y - stroke[0]![1]) > 0.015));
    setHasInk(complete.length > 0);
    onChange(valid ? complete : []);
  }
  function clear() {
    const surface = canvas.current;
    if (surface) surface.getContext('2d')?.clearRect(0, 0, surface.width, surface.height);
    strokes.current = [];
    setHasInk(false);
    onChange([]);
  }
  return <div className="space-y-2">
    <p>Draw your signature with a mouse, finger, or stylus.</p>
    <canvas ref={canvas} aria-label="Draw your signature" className="block h-32 w-full max-w-xl touch-none rounded-md border border-gray-400 bg-white"
      width={900} height={225} onPointerDown={start} onPointerMove={move} onPointerUp={finish}
      onPointerCancel={finish} onLostPointerCapture={finish} />
    <button type="button" className={button} disabled={!hasInk || drawing} onClick={clear}>Clear signature</button>
  </div>;
}

async function pdfUrl(item: Packet, signed = false) {
  const { data } = await apiClient.get<Blob>(base + '/' + item.id + '/document', {
    params: signed ? { copy: 'signed' } : {}, responseType: 'blob',
  });
  return URL.createObjectURL(data);
}

function PacketCard({ item, admin, model, act }: {
  item: Packet; admin: boolean; model: SigningPage;
  act: (work: () => Promise<unknown>) => Promise<void>;
}) {
  const [preview, setPreview] = useState('');
  const [consent, setConsent] = useState(false);
  const [approved, setApproved] = useState(false);
  const [strokes, setStrokes] = useState<Strokes>([]);
  const [saved, setSaved] = useState(false);
  const [stamp, setStamp] = useState(false);
  const [busy, setBusy] = useState(false);
  const previewRef = useRef('');
  useEffect(() => () => { if (previewRef.current) URL.revokeObjectURL(previewRef.current); }, []);
  const agency = item.signer === 'AGENCY';
  const counterparty = item.kind === 'TENANT' ? 'Tenant' : 'Corporate landlord representative';
  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    try { await act(work); } finally { setBusy(false); }
  }
  async function open() {
    const url = await pdfUrl(item);
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    previewRef.current = url;
    setPreview(url);
  }
  return <article className={panel}>
    <h3 className="font-semibold">{item.title}</h3>
    <p className="text-sm">{item.relationship} · Version {item.version}</p>
    <p className="text-sm font-medium">{item.completedAt ? 'Fully signed' : item.releasedAt ? 'Awaiting signature' : 'Draft for review'}</p>
    <ul className="space-y-1 text-sm">
      <li>{counterparty} · {item.counterpartySignedAt ? <time dateTime={item.counterpartySignedAt}>{time.format(new Date(item.counterpartySignedAt))} (Nairobi)</time> : 'Pending'}</li>
      <li>Property Insiders MD · {item.agencySignedAt ? <time dateTime={item.agencySignedAt}>{time.format(new Date(item.agencySignedAt))} (Nairobi)</time> : 'Pending'}</li>
    </ul>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={button} disabled={busy} onClick={() => void run(open)}>Review agreement PDF</button>
      {!!item.completedAt && <button type="button" className={button} disabled={busy} onClick={() => void run(async () => {
        const url = await pdfUrl(item, true);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'uat-agreement-signed.pdf';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      })}>Download signed PDF</button>}
    </div>
    {preview && <div className="space-y-2">
      <iframe title={'Agreement PDF for ' + item.relationship} src={preview} className="h-[28rem] w-full rounded-md border" />
      <a href={preview} download="uat-agreement-for-review.pdf" className="text-sm underline">Download reviewed PDF</a>
    </div>}
    {admin && model.releaseEnabled && !item.releasedAt && preview && <div className="space-y-2">
      <label className="flex items-center gap-2"><input type="checkbox" checked={approved} onChange={event => setApproved(event.target.checked)} />
        I approve this PDF and these two signers for UAT.</label>
      <button type="button" className={button} disabled={busy || !approved} onClick={() => void run(() =>
        apiClient.post(base + '/' + item.id + '/release', { sha256: item.documentHash, approved: true }))}>Send for UAT signatures</button>
    </div>}
    {item.canSign && preview && <div className="space-y-3">
      {agency && model.assets.includes('SIGNATURE') && <label className="flex items-center gap-2">
        <input type="checkbox" checked={saved} onChange={event => { setSaved(event.target.checked); setStrokes([]); }} />
        Use my saved signature for this agreement
      </label>}
      {!saved && <SignaturePad onChange={setStrokes} />}
      {agency && model.assets.includes('STAMP') && <label className="flex items-center gap-2">
        <input type="checkbox" checked={stamp} onChange={event => setStamp(event.target.checked)} /> Apply company stamp to this agreement
      </label>}
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} />
        I reviewed this PDF and intend to sign it for UAT.
      </label>
      <button type="button" className={button} disabled={busy || !consent || (!saved && !strokes.length)} onClick={() => void run(() =>
        apiClient.post(base + '/' + item.id + '/sign', { sha256: item.documentHash, consent: true,
          ...(saved ? { useStoredSignature: true } : { strokes }), applyStamp: stamp }))}>Sign UAT agreement</button>
    </div>}
  </article>;
}

function readFile(file: File) {
  return new Promise<string>((resolve, reject) => {
    const input = new FileReader();
    input.onerror = () => reject(new Error('The PNG could not be read.'));
    input.onload = () => typeof input.result === 'string'
      ? resolve(input.result.split(',')[1] ?? '') : reject(new Error('The PNG could not be read.'));
    input.readAsDataURL(file);
  });
}

export function AgreementSigning({ administration }: { administration?: Administration }) {
  const [model, setModel] = useState<SigningPage>();
  const [error, setError] = useState('');
  const [assignmentId, setAssignmentId] = useState('');
  const [busy, setBusy] = useState(false);
  const admin = Boolean(administration);
  const selected = administration?.assignments.find(item => item.id === assignmentId);

  async function load(after?: string) {
    const { data } = await apiClient.get<SigningPage>(base, { params: { ...(admin ? { scope: 'admin' } : {}), after } });
    setModel(current => after && current ? { ...data, items: [...current.items, ...data.items] } : data);
  }
  useEffect(() => { void load().catch(() => setError('UAT signing could not be loaded.')); }, [admin]);
  async function act(work: () => Promise<unknown>, reload = true) {
    setError('');
    try { await work(); if (reload) await load(); }
    catch (failure) {
      const response = failure as { response?: { data?: { error?: { message?: string } } }; message?: string };
      setError(response.response?.data?.error?.message ?? response.message ?? 'The signing request failed.');
    }
  }
  async function saveAsset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const file = fields.get('asset');
    const type = fields.get('type');
    setBusy(true);
    try {
      await act(async () => {
        if (!(file instanceof File) || !file.size || file.size > 200000) throw new Error('Choose a PNG of up to 200 KB.');
        await apiClient.put(base + '/assets/' + String(type), { png: await readFile(file) });
        form.reset();
      });
    } finally { setBusy(false); }
  }
  if (!admin && model && !model.items.length && !model.next && !error) return null;
  return <section className={panel} aria-labelledby="uat-agreement-signing">
    <h2 id="uat-agreement-signing" className="text-lg font-semibold">UAT agreement signing</h2>
    {error && <p role="alert">{error}</p>}
    {!model && !error && <p role="status">Loading signing requests…</p>}
    {administration && model && <div className="space-y-3">
      {!model.releaseEnabled && <p role="status">Review only. Sending and signing are disabled.</p>}
      {!model.agencyConfigured && <p role="status">The MD must be configured before preparing signing drafts.</p>}
      <form className={panel} onSubmit={event => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        setBusy(true);
        void act(() => apiClient.post(base + '/drafts', { assignmentId, versionId: fields.get('versionId') }))
          .finally(() => setBusy(false));
      }}>
        <h3 className="font-semibold">Prepare signing draft</h3>
        <label className="block">Existing test relationship <select className={field} required value={assignmentId}
          onChange={event => setAssignmentId(event.target.value)}>
          <option value="">Choose a relationship</option>
          {administration.assignments.map(item => <option key={item.id} value={item.id}>{item.relationship} · {item.version}</option>)}
        </select></label>
        <label className="block">Approved PDF version <select key={assignmentId} name="versionId" required className={field}>
          <option value="">Choose a published PDF</option>
          {administration.versions.filter(item => item.kind === selected?.kind).map(item =>
            <option key={item.id} value={item.id}>{item.title} · {item.version}</option>)}
        </select></label>
        <button className={button} disabled={busy || !model.agencyConfigured}>Prepare for review</button>
      </form>
    </div>}
    {model?.agency && <form className={panel} onSubmit={event => void saveAsset(event)}>
      <h3 className="font-semibold">Agency signing assets</h3>
      <p className="text-sm">Upload synthetic UAT assets as PNG files. Each use requires your confirmation.</p>
      <p className="text-sm">Stamp {model.assets.includes('STAMP') ? 'uploaded' : 'pending'} · Signature {model.assets.includes('SIGNATURE') ? 'uploaded' : 'pending'}</p>
      <label className="block">Asset type <select name="type" className={field}><option value="STAMP">Company stamp</option><option value="SIGNATURE">MD signature</option></select></label>
      <label className="block">PNG file <input name="asset" type="file" accept="image/png" required /></label>
      <button className={button} disabled={busy}>Save private asset</button>
    </form>}
    {model?.items.map(item => <PacketCard key={item.id} item={item} admin={admin} model={model}
      act={work => act(work)} />)}
    {model?.next && <button className={button} type="button" onClick={() => void act(() => load(model.next!), false)}>More signing requests</button>}
  </section>;
}
