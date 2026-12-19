'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Copy, ExternalLink, Plus } from 'lucide-react';
import { useApiData } from '@/lib/net/useApiData';
import { LoadFailed } from '../states/LoadFailed';
import { LinesSkeleton } from '../states/Skeleton';
import { BTN_DANGER_SM, BTN_SECONDARY, CARD_NEW, CHIP, LIST_CARD } from '../ui';
import { Group, Row } from './parts';
import { NewProductForm } from './NewProductForm';
import { comingSoonLine } from '@/lib/availability';
import { loadMoneySettings, money, type MoneySettings } from '@/lib/money/api';
import { deleteProduct, fileSize, loadProducts, loadPurchases, refundPurchase, updateProduct, type ProductView, type ProductsList, type PurchaseRow } from '@/lib/money/products';

/**
 * Settings > Products (Gumroad's product list and sales table, Lemon
 * Squeezy's orders): each product with its price, what it is, how many sold,
 * its page link, and Archive (hidden from new buyers; buyers keep access).
 * Delete only while nobody has bought it. Sales below, newest first, with a
 * two-step Refund that goes through Stripe and ends the buyer's access.
 */

function ProductRow({ p, retry }: { p: ProductView; retry: () => void }) {
  const [copied, setCopied] = useState(false);
  const [note, setNote] = useState('');
  const archive = async (archived: boolean) => { const r = await updateProduct(p.id, { archived }).catch(() => null); if (r && !r.ok) setNote(r.message); retry(); };
  const remove = async () => { const r = await deleteProduct(p.id).catch(() => null); if (r && !r.ok) setNote(r.message); else retry(); };
  const what = p.kind === 'file' ? `${p.file?.label ?? 'File'}${p.file ? `, ${fileSize(p.file.size)}` : ''}, ${p.downloadCap} downloads each` : `Watch online: ${p.source?.name ?? ''}`;
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-5 py-3" data-product-row={p.title}>
      <div className="min-w-0 max-w-[460px]">
        <p className="text-[15px]"><span className="font-semibold">{p.title}</span> · {p.priceText} {p.archived && <span className={CHIP}>Archived</span>}</p>
        <p className="text-[13px] text-[#4A4E55]">{what} · {p.sold} sold{p.refunded ? `, ${p.refunded} refunded` : ''}</p>
        {note && <p role="status" className="text-[13px] text-[#C42A14]">{note}</p>}
      </div>
      <span className="flex flex-wrap items-center gap-2">
        {!p.archived && <a href={p.pageUrl} target="_blank" rel="noreferrer" className={BTN_SECONDARY}><ExternalLink size={15} aria-hidden /> Open</a>}
        {!p.archived && <button type="button" onClick={() => { void navigator.clipboard?.writeText(p.pageUrl).then(() => setCopied(true)); }} className={BTN_SECONDARY}><Copy size={15} aria-hidden /> {copied ? 'Copied' : 'Copy link'}</button>}
        <button type="button" onClick={() => void archive(!p.archived)} className={BTN_SECONDARY}>{p.archived ? 'Put back on sale' : 'Archive'}</button>
        {p.sold === 0 && p.refunded === 0 && <button type="button" onClick={() => void remove()} className={BTN_SECONDARY}>Delete</button>}
      </span>
    </li>
  );
}

function RefundButton({ r, onDone }: { r: PurchaseRow; onDone: () => void }) {
  const [armed, setArmed] = useState(false);
  const [note, setNote] = useState('');
  if (!r.refundable) return null;
  const go = async () => {
    const out = await refundPurchase(r.id).catch(() => ({ ok: false as const, message: 'Could not reach Cue. Try again.' }));
    if (out.ok) onDone(); else { setNote(out.message); setArmed(false); }
  };
  return (
    <span className="flex items-center gap-2">
      {armed
        ? <><button type="button" onClick={() => void go()} className={BTN_DANGER_SM}>Refund {money(r.amount, r.currency)} and end access</button><button type="button" autoFocus onClick={() => setArmed(false)} className={BTN_SECONDARY}>Keep</button></>
        : <button type="button" onClick={() => setArmed(true)} className={BTN_SECONDARY}>Refund</button>}
      {note && <span role="status" className="text-[13px] text-[#C42A14]">{note}</span>}
    </span>
  );
}

const STATUS: Record<string, string> = { refunded: 'Refunded', disputed: 'Disputed' };

function Sales() {
  const { data, retry } = useApiData<PurchaseRow[]>('money-purchases', () => loadPurchases(), { pollMs: 20_000 });
  if (!data) return null;
  return (
    <Group title="Sales">
      {data.length === 0 ? <p className="px-5 py-4 text-[15px] text-[#4A4E55]">No sales yet. Share a product&apos;s link in your show notes, posts or bio.</p> : (
        <ul className={`${LIST_CARD} !rounded-none !border-0`}>
          {data.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3" data-sale-row={r.email}>
              <div className="min-w-0 max-w-[460px]">
                <p className="text-[15px]"><span className="font-semibold">{money(r.amount, r.currency)}</span> · {r.product}</p>
                <p className="text-[13px] text-[#4A4E55]">{r.email} · {new Date(r.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}{r.downloadCap && r.downloads ? ` · ${r.downloads} of ${r.downloadCap} downloads` : ''}</p>
              </div>
              <span className="flex items-center gap-2">{STATUS[r.status] && <span className={CHIP}>{STATUS[r.status]}</span>}<RefundButton r={r} onDone={retry} /></span>
            </li>
          ))}
        </ul>
      )}
    </Group>
  );
}

function Products({ list, retry }: { list: ProductsList; retry: () => void }) {
  const [adding, setAdding] = useState(false);
  return (
    <Group title="Products">
      <p className="px-5 pt-4 text-[14px] text-[#4A4E55]">One-time sales: a file to download, or a replay or export to watch. Cue keeps {list.feePercent}%; Stripe&apos;s card fee comes out of your payout. Buyers get their own link by email; no account needed.</p>
      {list.products.length > 0 && <ul className={`${LIST_CARD} !rounded-none !border-0`}>{list.products.map((p) => <ProductRow key={p.id} p={p} retry={retry} />)}</ul>}
      {adding
        ? <NewProductForm maxMb={list.maxFileMb} onDone={() => { setAdding(false); retry(); }} />
        : <div className="px-5 py-4"><button type="button" onClick={() => setAdding(true)} className={`${CARD_NEW} flex w-full items-center justify-center gap-2 py-4 text-[15px] font-medium`} data-new-product><Plus size={16} aria-hidden /> New product</button></div>}
    </Group>
  );
}

export function ProductsSection() {
  const settings = useApiData<MoneySettings>('money-settings', () => loadMoneySettings());
  const { data, error, loading, retry } = useApiData<ProductsList>('money-products', () => loadProducts());
  const s = settings.data;
  if ((loading && !data) || (settings.loading && !s)) return <div className="rounded-[20px] border-[1.5px] border-[#E3E5E8] p-5"><LinesSkeleton label="Loading your products" lines={3} /></div>;
  if (!data || !s) return error ? <LoadFailed error={error} what="your products" onRetry={retry} /> : null;
  if (!s.setUp) return <Group><Row title="Products" hint={comingSoonLine('Selling products')}><span className={CHIP}>Coming soon</span></Row></Group>;
  return (
    <div className="space-y-6">
      {!s.ready && <p className="text-[15px] text-[#4A4E55]">Connect Stripe in <Link href="/dashboard/settings?s=payouts" className="font-medium text-black underline underline-offset-2">Get paid</Link> first. Until then product pages say &quot;not on sale&quot;.</p>}
      <Products list={data} retry={retry} />
      <Sales />
    </div>
  );
}
