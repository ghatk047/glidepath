import { useEffect, useState } from 'react';
import type { GenerateEstimate } from '@glidepath/api-contract';
import { useApiClient } from '../data';
import { ESTIMATE } from './copy';

/**
 * The brew estimate on the review step (NXT-06): time, tokens and API-equivalent dollars, as tier 2 computes them
 * (`GET /api/onboarding/estimate`). Informational only: it never blocks Create, and on any failure (signed out without
 * open sign-up, offline) nothing is shown.
 */
export function ReviewEstimate() {
  const client = useApiClient();
  const [estimate, setEstimate] = useState<GenerateEstimate | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    client
      .onboardingEstimate({ signal: ctrl.signal })
      .then((e) => {
        if (!ctrl.signal.aborted) setEstimate(e);
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [client]);
  if (!estimate) return null;
  const chips = [ESTIMATE.minutes(estimate), ESTIMATE.tokens(estimate), ESTIMATE.usd(estimate)].filter((c): c is string => c !== null);
  const coverage = ESTIMATE.coverage(estimate);
  return (
    <div className="gp-onb-estimate" data-estimate={estimate.basis} title={ESTIMATE.basis(estimate)}>
      <span className="gp-onb-estimate-k">{ESTIMATE.label}</span>
      {chips.map((c) => (
        <span key={c} className="gp-chip-x">
          {c}
        </span>
      ))}
      {coverage ? (
        <span className="gp-chip-x" data-tone={estimate.coveredByPlan ? 'pos' : undefined}>
          {coverage}
        </span>
      ) : null}
    </div>
  );
}
