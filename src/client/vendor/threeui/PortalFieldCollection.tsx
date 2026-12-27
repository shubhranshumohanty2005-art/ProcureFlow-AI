/*
 * Vendored from @designcodeio/threeui v1.2.0 (https://github.com/MengTo/threeui)
 * MIT License — Copyright (c) 2026 Meng To. See ./LICENSE.
 *
 * Scoped to the "flow-field" variant requested by ProcureFlow AI.
 */
import { lazy, Suspense } from 'react';
import type { NeuformBatchEffectProps } from './FlowField';
import './threeui.css';

export type PortalFieldVariant = 'flow-field';

export type PortalFieldCollectionProps = NeuformBatchEffectProps & {
  variant: 'flow-field';
};

const FlowVariant = lazy(() =>
  import('./FlowField').then((module) => ({ default: module.FlowField })),
);

const FALLBACK = <div className="threeui-background portal-field" />;

export function PortalFieldCollection(props: PortalFieldCollectionProps) {
  const { variant: _variant, ...variantProps } = props;
  return (
    <Suspense fallback={FALLBACK}>
      <FlowVariant {...variantProps} />
    </Suspense>
  );
}
