'use client';

import { useState } from 'react';
import { Plus, Search, Mic } from 'lucide-react';
import {
  Button, ButtonLink, Field, Input, Select, Card, Panel, CardHeader,
  Badge, Avatar, AvatarGroup, Tabs, Modal,
} from '@/components/cue';

// Cue design-system reference — every token + primitive in one place.
// Visit /preview/system to review and lock the system before building screens.

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-3 border-b border-white/[0.06] py-6 sm:grid-cols-[160px_1fr]">
      <div className="font-cockpit text-[11px] uppercase tracking-wider text-cue-faint">{label}</div>
      <div className="flex flex-wrap items-center gap-3">{children}</div>
    </div>
  );
}

const SWATCHES: { name: string; cls: string }[] = [
  { name: 'bg', cls: 'bg-cue-bg' },
  { name: 'surface', cls: 'bg-cue-surface' },
  { name: 'raised', cls: 'bg-cue-raised' },
  { name: 'overlay', cls: 'bg-cue-overlay' },
  { name: 'lime', cls: 'bg-cue-lime' },
  { name: 'lime-dim', cls: 'bg-cue-lime-dim' },
  { name: 'success', cls: 'bg-cue-success' },
  { name: 'danger', cls: 'bg-cue-danger' },
  { name: 'warn', cls: 'bg-cue-warn' },
  { name: 'info', cls: 'bg-cue-info' },
];

export default function SystemPage() {
  const [tab, setTab] = useState('overview');
  const [modal, setModal] = useState(false);

  return (
    <div className="min-h-screen bg-cue-bg px-6 py-16 font-body text-cue-text">
      <div className="mx-auto max-w-4xl">
        <div className="mb-12">
          <div className="font-cockpit text-[12px] uppercase tracking-[0.18em] text-cue-lime">Cue design system</div>
          <h1 className="mt-2 font-display text-4xl font-medium tracking-tight">Tokens &amp; primitives</h1>
          <p className="mt-3 text-cue-muted">The locked foundation. Everything in the app is built from these.</p>
        </div>

        {/* COLOR */}
        <h2 className="font-display text-2xl font-medium tracking-tight">Color</h2>
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
          {SWATCHES.map((s) => (
            <div key={s.name}>
              <div className={`h-16 rounded-cue border border-white/10 ${s.cls}`} />
              <div className="mt-1.5 font-cockpit text-[11px] text-cue-muted">{s.name}</div>
            </div>
          ))}
        </div>

        {/* TYPE */}
        <h2 className="mt-14 font-display text-2xl font-medium tracking-tight">Typography</h2>
        <div className="mt-4 space-y-3">
          <p className="font-display text-5xl font-medium tracking-tight">Display · Fraunces</p>
          <p className="font-body text-lg text-cue-muted">Body · Figtree — the humanist sans used for product copy and UI.</p>
          <p className="font-cockpit text-sm uppercase tracking-wider text-cue-faint">Mono · IBM Plex — labels &amp; data</p>
        </div>

        {/* PRIMITIVES */}
        <h2 className="mt-14 font-display text-2xl font-medium tracking-tight">Primitives</h2>
        <Card className="mt-4 px-6">
          <Row label="Buttons">
            <Button>Primary</Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="subtle">Subtle</Button>
            <Button variant="danger">Danger</Button>
            <Button size="sm"><Plus size={15} /> Small</Button>
            <ButtonLink href="#" size="lg">Link button</ButtonLink>
            <Button disabled>Disabled</Button>
          </Row>

          <Row label="Inputs">
            <div className="w-full max-w-sm space-y-3">
              <Field label="Email" htmlFor="e"><Input id="e" placeholder="you@example.com" /></Field>
              <Field label="With error" error="Something's off"><Input error placeholder="invalid" /></Field>
              <Field label="Use case" hint="Optional">
                <Select><option>Podcasting</option><option>Streaming</option></Select>
              </Field>
            </div>
          </Row>

          <Row label="Badges">
            <Badge tone="lime" dot>Live</Badge>
            <Badge tone="success">Ready</Badge>
            <Badge tone="danger" dot>Rec</Badge>
            <Badge tone="warn">Rendering</Badge>
            <Badge tone="info">4K</Badge>
            <Badge>Neutral</Badge>
          </Row>

          <Row label="Avatars">
            <Avatar name="Maya Okafor" size="lg" />
            <Avatar name="Theo" />
            <Avatar name="Devi" size="sm" />
            <AvatarGroup names={['A', 'B', 'C', 'D']} />
          </Row>

          <Row label="Tabs">
            <div className="w-full">
              <Tabs
                value={tab}
                onChange={setTab}
                items={[
                  { id: 'overview', label: 'Overview', icon: <Search size={15} /> },
                  { id: 'audio', label: 'Audio', icon: <Mic size={15} /> },
                  { id: 'settings', label: 'Settings' },
                ]}
              />
            </div>
          </Row>

          <Row label="Modal">
            <Button onClick={() => setModal(true)}>Open modal</Button>
          </Row>
        </Card>

        {/* SURFACES */}
        <h2 className="mt-14 font-display text-2xl font-medium tracking-tight">Surfaces</h2>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Card>
            <CardHeader title="Card" action={<Badge tone="lime">new</Badge>} />
            <div className="p-5 text-sm text-cue-muted">A standard surface for grouping content. Hover me →</div>
          </Card>
          <Panel className="p-5">
            <div className="font-display text-lg font-medium">Panel</div>
            <p className="mt-1 text-sm text-cue-muted">Elevated surface with deep shadow — modals, hero tiles.</p>
          </Panel>
        </div>
      </div>

      <Modal
        open={modal}
        onClose={() => setModal(false)}
        title="Modal title"
        footer={<><Button variant="ghost" onClick={() => setModal(false)}>Cancel</Button><Button onClick={() => setModal(false)}>Confirm</Button></>}
      >
        <p className="text-sm text-cue-muted">This is a Cue modal — centered, dimmed backdrop, Esc / backdrop to close.</p>
      </Modal>
    </div>
  );
}
