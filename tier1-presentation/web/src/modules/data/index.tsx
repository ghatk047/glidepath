import type { Tenant } from '@glidepath/api-contract';
import { GlassPanel, Grid } from '@glidepath/ui/glass';
import { useBindContext } from '../../bind';
import { useBundle, useTenants } from '../../data';
import { CLIENT_TYPE_LABEL } from '../../onboarding/copy';
import { BundlePanel } from './BundlePanel';
import { COPY, LIFECYCLE_LABEL } from './copy';
import { dataCss } from './styles';
import { TeamPanel } from './TeamPanel';

function DataStyles() {
  return (
    <style href="glidepath-web-data" precedence="glidepath">
      {dataCss}
    </style>
  );
}

function Fact({ term, value, id }: { term: string; value: string; id: string }) {
  return (
    <div>
      <dt>{term}</dt>
      <dd data-fact={id}>{value}</dd>
    </div>
  );
}

function IdentityPanel({ tenant, row, semver }: { tenant: string; row: Tenant | undefined; semver: string | undefined }) {
  const lifecycle = row ? (row.lifecycle ?? 'ready') : null;
  return (
    <GlassPanel
      span={7}
      header={{
        label: COPY.identity,
        status: lifecycle ? (
          <span className="gp-dt-chip" data-tone={lifecycle === 'ready' ? 'pos' : lifecycle === 'failed' ? 'warn' : 'accent'}>
            {LIFECYCLE_LABEL[lifecycle]}
          </span>
        ) : undefined,
      }}
      loading={row === undefined}
    >
      <div className="gp-dt-id">
        <span className="gp-dt-mono" role="img" aria-label={COPY.monogram(tenant)} data-testid="monogram">
          {row?.monogram ?? tenant.toUpperCase()}
        </span>
        <dl className="gp-dt-facts">
          <Fact id="name" term={COPY.name} value={row?.name ?? COPY.none} />
          <Fact id="client" term={COPY.client} value={row?.clientType ? CLIENT_TYPE_LABEL[row.clientType] : COPY.none} />
          <Fact id="industry" term={COPY.industry} value={row?.industry ?? COPY.none} />
          <Fact id="lifecycle" term={COPY.lifecycle} value={lifecycle ? LIFECYCLE_LABEL[lifecycle] : COPY.none} />
          <Fact id="model" term={COPY.model} value={semver ?? COPY.none} />
        </dl>
      </div>
    </GlassPanel>
  );
}

/**
 * Tenant data (module `data`, TEN-05): who this tenant is, how its data is kept apart, its team (invites) and its
 * bundle (export and import). Every value is tier 2's; owners get Export, Import and Add invites, every other
 * role reads the same panels.
 */
export default function Data() {
  const { tenant } = useBindContext();
  const tenants = useTenants();
  const bundle = useBundle(tenant);
  const row = tenants.data?.tenants.find((t) => t.slug === tenant);
  const owner = row ? row.role === 'owner' : undefined;
  return (
    <main className="gp-module gp-data" data-module="data" aria-label={COPY.screen}>
      <DataStyles />
      <Grid>
        <IdentityPanel tenant={tenant} row={row} semver={bundle.data?.modelVersion.semver} />
        <GlassPanel span={5} header={{ label: COPY.isolation, status: <span className="gp-dt-chip" data-tone="pos">{COPY.isolated}</span> }}>
          <ul className="gp-dt-lines">
            <li>{COPY.isolationLine}</li>
            <li>{COPY.exportLine}</li>
          </ul>
        </GlassPanel>
        <TeamPanel tenant={tenant} owner={owner === true} />
        <BundlePanel tenant={tenant} owner={owner} />
      </Grid>
    </main>
  );
}
