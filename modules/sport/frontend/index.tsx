// Sport: the week (by default) with drag-and-drop inside it, the month, the
// weekly template, a session's details (Fait / Pas fait, mood, comment, time,
// duration, day, exercises), sessions added by hand (deletable), the
// exercise library, the summary, export. A click on a session (week, month,
// home card) shows its exercises. Home card: today's sessions.
import './sport.css';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  Button,
  defineFrontendModule,
  ErrorMessage,
  errorMessage,
  Page,
  StateBadge,
  UndoToast,
  useApi,
  useModule,
  onPhone,
} from '@hub/sdk/frontend';
import { type Exercise } from '../shared/exercises';
import { addDays, mondayOf, type Session } from '../shared/plan';
import type { WeekDto } from '../shared/types';
import { MonthView, WeekView } from './Calendar';
import { Library } from './Library';
import { SessionEditor, SummaryCard } from './Sessions';
import { TemplateEditor } from './TemplateEditor';
import { ExerciseLines, LibraryOptions, Run, STATUS, dayLabel } from './common';

type Undo = { message: string; restore: string };

function SportPage() {
  const module = useModule();
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<'week' | 'month' | 'template' | 'exercises'>('week');
  const [undo, setUndo] = useState<Undo | null>(null);
  const library = useApi<{ exercises: Exercise[] }>(module.url('/exercises'));
  const exercises = library.data?.exercises ?? [];
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const start = params.get('week') ?? '';
  const data = useApi<WeekDto>(module.url(`/week${start ? `?start=${start}` : ''}`));
  const w = data.data;
  const [month, setMonth] = useState<string | null>(null);
  const shownMonth = month ?? (w ? addDays(w.week, 3).slice(0, 7) : null);
  const run: Run = async (action) => {
    setError(null);
    try {
      await action();
      return true;
    } catch (err) {
      setError(errorMessage(err));
      return false;
    } finally {
      data.reload();
      library.reload();
    }
  };
  const goWeek = (monday: string) => {
    setSelected(null);
    setParams({ week: monday });
    setTab('week');
  };
  const exportMonth = async (format: 'csv' | 'md') => {
    if (!shownMonth) return;
    setNotice(null);
    await run(async () => {
      const last = new Date(
        Date.UTC(Number(shownMonth.slice(0, 4)), Number(shownMonth.slice(5, 7)), 0),
      )
        .toISOString()
        .slice(0, 10);
      const r = await module.api.post<{ path?: string; count?: number }>('/export', {
        format,
        from: `${shownMonth}-01`,
        to: last,
      });
      setNotice(
        r.path
          ? `${r.count} séance(s) exportée(s) : ${r.path}`
          : 'Export annulé : rien n’a été enregistré.',
      );
    });
  };
  const session = w?.days.flatMap((d) => d.sessions).find((s) => s.id === selected) ?? null;
  // On the phone the open session is under the week: brought into view (the PC shows both).
  useEffect(() => {
    if (selected && onPhone())
      document
        .querySelector('.sp-editor')
        ?.closest('.card')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [selected]);

  return (
    <Page
      title="Sport"
      subtitle="Ta semaine type, tes séances validées, ton bilan."
      actions={
        <>
          <Button variant="secondary" onClick={() => void exportMonth('csv')}>
            Exporter le mois (CSV)…
          </Button>
          <Button variant="secondary" onClick={() => void exportMonth('md')}>
            (Markdown)…
          </Button>
        </>
      }
    >
      {error && <ErrorMessage>{error}</ErrorMessage>}
      {data.error && <ErrorMessage>{data.error}</ErrorMessage>}
      {notice && <p className="small muted">{notice}</p>}
      {w && (
        <>
          <SummaryCard week={w.summary} month={w.month} streak={w.streak} />
          <nav className="sp-tabs" role="tablist">
            {(
              [
                ['week', 'Semaine'],
                ['month', 'Mois'],
                ['template', 'Semaine type'],
                ['exercises', 'Exercices'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => setTab(id)}
              >
                {label}
              </button>
            ))}
          </nav>
          {tab === 'week' && (
            <>
              <div className="sp-row sp-nav">
                <Button variant="secondary" small onClick={() => goWeek(addDays(w.week, -7))}>
                  ‹ Semaine précédente
                </Button>
                <strong>Semaine du {dayLabel(w.week, true)}</strong>
                <Button variant="secondary" small onClick={() => goWeek(addDays(w.week, 7))}>
                  Semaine suivante ›
                </Button>
                {w.week !== mondayOf(w.today) && (
                  <Button variant="secondary" small onClick={() => goWeek(mondayOf(w.today))}>
                    Cette semaine
                  </Button>
                )}
              </div>
              {w.template.length === 0 && (
                <p className="muted">
                  Pas encore de semaine type : remplis-la dans l’onglet « Semaine type », ou ajoute
                  des séances jour par jour.
                </p>
              )}
              <WeekView week={w} run={run} selected={selected} onSelect={setSelected} />
              {session && (
                <SessionEditor
                  key={`${session.id}|${session.start}|${session.durationMin}|${session.comment}|${JSON.stringify(session.exercises)}`}
                  session={session}
                  week={w}
                  library={exercises}
                  run={run}
                  onClose={() => setSelected(null)}
                  onDeleted={(d) => {
                    setSelected(null);
                    setUndo({
                      message: `Séance supprimée : « ${d.name} »`,
                      restore: `/sessions/${d.id}/restore`,
                    });
                  }}
                />
              )}
            </>
          )}
          {tab === 'month' && shownMonth && (
            <>
              <div className="sp-row sp-nav">
                <Button
                  variant="secondary"
                  small
                  onClick={() => setMonth(addMonth(shownMonth, -1))}
                >
                  ‹
                </Button>
                <strong>
                  {new Date(`${shownMonth}-15T12:00:00`).toLocaleDateString('fr-FR', {
                    month: 'long',
                    year: 'numeric',
                  })}
                </strong>
                <Button variant="secondary" small onClick={() => setMonth(addMonth(shownMonth, 1))}>
                  ›
                </Button>
              </div>
              <MonthView month={shownMonth} onWeek={goWeek} />
            </>
          )}
          {tab === 'template' && (
            <TemplateEditor
              key={w.template.map((t) => t.id).join()}
              template={w.template}
              library={exercises}
              run={run}
            />
          )}
          {tab === 'exercises' && (
            <Library
              library={exercises}
              run={run}
              onDeleted={(e) =>
                setUndo({
                  message: `Exercice supprimé : « ${e.name} »`,
                  restore: `/exercises/${e.id}/restore`,
                })
              }
            />
          )}
          <LibraryOptions library={exercises} />
        </>
      )}
      {undo && (
        <UndoToast
          message={undo.message}
          onUndo={() => void run(() => module.api.post(undo.restore))}
          onDismiss={() => setUndo(null)}
        />
      )}
    </Page>
  );
}

function addMonth(month: string, n: number): string {
  const d = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

function HomeWidget() {
  const module = useModule();
  const { data } = useApi<{ today: string; sessions: Session[] }>(module.url('/home'));
  const [open, setOpen] = useState<string | null>(null);
  if (!data) return null;
  if (!data.sessions.length) return <p className="small muted">Pas de séance aujourd’hui.</p>;
  return (
    <ul className="sp-home small">
      {data.sessions.map((s) => (
        <li key={s.id}>
          <button
            type="button"
            className="sp-home__session"
            aria-expanded={open === s.id}
            title="Voir les exercices"
            onClick={(e) => {
              // The home card is a link to the module: this click only opens the list.
              e.preventDefault();
              e.stopPropagation();
              setOpen(open === s.id ? null : s.id);
            }}
          >
            <strong>{s.name}</strong> · {s.start} · {s.durationMin} min
            {s.exercises.length > 0 &&
              ` · ${s.exercises.length} exercice${s.exercises.length > 1 ? 's' : ''}`}
          </button>{' '}
          {s.status !== 'planned' && (
            <StateBadge tone={STATUS[s.status].tone}>{STATUS[s.status].label}</StateBadge>
          )}
          {open === s.id && <ExerciseLines lines={s.exercises} />}
        </li>
      ))}
    </ul>
  );
}

export default defineFrontendModule({
  pages: [{ path: '', component: SportPage }],
  HomeWidget,
});
