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
  const parts = [ESTIMATE.minutes(estimate), ESTIMATE.tokens(estimate), ESTIMATE.usd(estimate)].filter((c): c is string => c !== null);
  const coverage = ESTIMATE.coverage(estimate);
  // UAT-4: one clear block right above Create, in a larger type: time, tokens, ≈ dollars, who pays, and that the
  // build needs no watching. Never blocks Create.
  return (
    <div className="gp-onb-estimate" data-estimate={estimate.basis} title={ESTIMATE.basis(estimate)} role="note">
      <span className="gp-onb-estimate-k">{ESTIMATE.label}</span>
      <p className="gp-onb-estimate-v">
        {parts.map((c, i) => (
          <span key={c} data-estimate-part={i}>
            {c}
          </span>
        ))}
        {coverage ? (
          <span className="gp-chip-x" data-tone={estimate.coveredByPlan ? 'pos' : undefined} data-coverage="">
            {coverage}
          </span>
        ) : null}
      </p>
      <p className="gp-note-x" data-estimate-leave="">
        {ESTIMATE.leave}
      </p>
    </div>
  );
}
