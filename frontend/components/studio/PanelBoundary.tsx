'use client';

import { Component, type ComponentType, type ErrorInfo, type ReactNode } from 'react';
import * as Sentry from '@sentry/nextjs';
import { logger } from '@/lib/logger';
import { hashTag } from '@/lib/monitoring/scrub';
import { BTN_SECONDARY, DIALOG } from '@/components/tape/ui';

/**
 * A studio side panel that crashes takes only itself down: the call, the
 * recording and the other panels keep running. Pattern from Slack and Linear,
 * whose side panes fail in place with one calm line and a retry while the
 * rest of the app keeps working (a crash in chat must never end a show).
 * The error is reported (when monitoring is on) with the panel's name and the
 * session as a hashed tag; closing the panel or pressing Try again remounts it.
 */

interface PanelProps { isOpen?: boolean; open?: boolean; onClose?: () => void }

interface Props { panel: string; open: boolean; onClose?: () => void; children: ReactNode }
interface State { failed: boolean }

function sessionTag(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  const m = /\/studio\/([^/?#]+)/.exec(window.location.pathname);
  return m ? hashTag(m[1]) : undefined;
}

export class PanelBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State { return { failed: true }; }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    logger.error(`Studio panel "${this.props.panel}" crashed`, error);
    Sentry.withScope((scope) => {
      scope.setTags({ feature: 'studio-panel', panel: this.props.panel, ...(sessionTag() ? { session: sessionTag() } : {}) });
      scope.setContext('react', { componentStack: info.componentStack ?? '' });
      Sentry.captureException(error);
    });
  }

  componentDidUpdate(prev: Props): void {
    // Closing the panel clears the failure, so opening it again starts fresh.
    if (prev.open && !this.props.open && this.state.failed) this.setState({ failed: false });
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    if (!this.props.open) return null;
    return (
      <div role="alert" className={`fixed bottom-24 right-4 z-40 w-[320px] max-w-[calc(100vw-32px)] p-4 text-black ${DIALOG}`}>
        <p className="text-[15px] font-semibold">This panel stopped working.</p>
        <p className="mt-1 text-[14px] text-[#4A4E55]">Your call and recording are fine.</p>
        <div className="mt-3 flex gap-2">
          <button type="button" className={BTN_SECONDARY} onClick={() => this.setState({ failed: false })}>Try again</button>
          {this.props.onClose && <button type="button" className={BTN_SECONDARY} onClick={this.props.onClose}>Close</button>}
        </div>
      </div>
    );
  }
}

/** Wraps a panel component (isOpen/open + onClose props) in its own boundary. */
export function withPanelBoundary<P extends PanelProps>(Inner: ComponentType<P>, panel: string): ComponentType<P> {
  function Guarded(props: P) {
    return (
      <PanelBoundary panel={panel} open={props.isOpen ?? props.open ?? true} onClose={props.onClose}>
        <Inner {...props} />
      </PanelBoundary>
    );
  }
  Guarded.displayName = `Guarded(${panel})`;
  return Guarded;
}
