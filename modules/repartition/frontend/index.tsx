// Frontend of « Répartition »: the list of répartitions (open, archived,
// deleted and recoverable, broken files), « Nouvelle répartition » and the
// page of one répartition. PC only in this version.
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  Button,
  Card,
  defineFrontendModule,
  EmptyState,
  ErrorMessage,
  errorMessage,
  Icon,
  Page,
  ProgressBar,
  useApi,
  useModule,
} from '@hub/sdk/frontend';
import type { Summary } from '../backend/index';
import { CreatePage, FormatLinks } from './CreatePage';
import { RepartitionPage } from './RepartitionPage';
import './repartition.css';

interface ListDto {
  items: Summary[];
  broken: { fichier: string; raison: string }[];
  deleted: Summary[];
}

const PHASE: Record<Summary['phase'], string> = {
  avant: 'à venir',
  'en-cours': 'en cours',
  fini: 'terminée',
};

function Row(props: { item: Summary; children?: React.ReactNode }) {
  const module = useModule();
  const { item } = props;
  return (
    <li className="rpt-item">
      <div className="rpt-item__main">
        <Link to={module.path(`r/${item.id}`)}>{item.nom}</Link>
        <span className="small muted">
          {item.debut} → {item.fin} · {PHASE[item.phase]} · {item.fait}/{item.budget} unités
          {item.alertes > 0 ? ` · ${item.alertes} alerte${item.alertes > 1 ? 's' : ''}` : ''}
        </span>
        <ProgressBar value={item.budget ? Math.min(1, item.fait / item.budget) : 0} />
      </div>
      {props.children}
    </li>
  );
}

function ListPage() {
  const module = useModule();
  const navigate = useNavigate();
  const { data, error, reload } = useApi<ListDto>(module.url('/list'));
  const [problem, setProblem] = useState<string | null>(null);
  const [archived, setArchived] = useState(false);
  const active = data?.items.filter((i) => !i.archivee) ?? [];
  const old = data?.items.filter((i) => i.archivee) ?? [];
  return (
    <Page
      title="Répartition"
      subtitle="Répartir un temps limité entre des postes, puis cocher ce qui est fait, jour après jour. Pas un horaire."
      actions={
        <>
          <Button onClick={() => navigate(module.path('nouvelle'))}>
            <Icon name="plus" /> Nouvelle répartition
          </Button>
          <Button
            variant="secondary"
            onClick={() =>
              void module.api.post('/reveal').catch((e) => setProblem(errorMessage(e)))
            }
          >
            <Icon name="folder" /> Ouvrir le dossier
          </Button>
        </>
      }
    >
      {(error || problem) && <ErrorMessage>{error ?? problem}</ErrorMessage>}
      <Card title="Répartitions">
        {data && active.length === 0 ? (
          <EmptyState title="Aucune répartition">
            Crée-en une à la main, ou importe un JSON au format documenté.
          </EmptyState>
        ) : (
          <ul className="rpt-list">
            {active.map((i) => (
              <Row key={i.id} item={i} />
            ))}
          </ul>
        )}
      </Card>
      {old.length > 0 && (
        <Card
          title={`Archivées (${old.length})`}
          actions={
            <Button small variant="secondary" onClick={() => setArchived(!archived)}>
              {archived ? 'Cacher' : 'Voir'}
            </Button>
          }
        >
          {archived && (
            <ul className="rpt-list">
              {old.map((i) => (
                <Row key={i.id} item={i} />
              ))}
            </ul>
          )}
        </Card>
      )}
      {data && data.deleted.length > 0 && (
        <Card title={`Supprimées (${data.deleted.length}), récupérables`}>
          <ul className="rpt-list">
            {data.deleted.map((i) => (
              <li key={i.id} className="rpt-item">
                <div className="rpt-item__main">
                  <span>{i.nom}</span>
                  <span className="small muted">
                    {i.debut} → {i.fin}
                  </span>
                </div>
                <Button
                  small
                  variant="secondary"
                  onClick={() =>
                    void module.api
                      .post(`/deleted/${i.id}/restore`)
                      .then(reload)
                      .catch((e) => setProblem(errorMessage(e)))
                  }
                >
                  <Icon name="undo" /> Récupérer
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {data && data.broken.length > 0 && (
        <Card title="Fichiers illisibles (laissés tels quels)">
          <ul>
            {data.broken.map((b) => (
              <li key={b.fichier}>
                {b.fichier} : <span className="muted">{b.raison}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <Card title="Format d’import">
        <p className="small muted">
          Le format est documenté pour qu’un autre outil (une IA, par exemple) puisse produire un
          fichier valide sans aide.
        </p>
        <FormatLinks />
      </Card>
    </Page>
  );
}

export default defineFrontendModule({
  pages: [
    { path: '', component: ListPage },
    { path: 'nouvelle', component: CreatePage },
    { path: 'r/:id', component: RepartitionPage },
  ],
});
