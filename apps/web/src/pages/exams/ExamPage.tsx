import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { Eye, EyeOff, Play, Settings, Square, Trash2 } from 'lucide-react';
import type { ExamDetail } from '@kc/shared';
import { ApiError, api } from '../../api/client';
import { Page } from '../../components/AppShell';
import { Button, Card, ErrorState, ListSkeleton, Modal, Tabs, useToast } from '../../components/ui';
import { ExamForm } from './ExamForm';
import { ExamStatusBadge } from './ExamsPage';
import { PaperTab, useExamCache } from './PaperTab';
import { ResultsTab } from './ResultsTab';
import { StudentsTab, useCandidates } from './StudentsTab';

export function ExamPage() {
  const { examId } = useParams({ from: '/app/exams/$examId' });
  const exam = useQuery({ queryKey: ['exam', examId], queryFn: () => api.exams.get(examId) });
  if (!exam.data)
    return (
      <Page title="Online exam" back="/exams">
        <Card>
          {exam.isError ? (
            <ErrorState error={exam.error} onRetry={() => exam.refetch()} />
          ) : (
            <ListSkeleton />
          )}
        </Card>
      </Page>
    );
  return <Loaded exam={exam.data} />;
}

type Ask = 'start' | 'end' | 'release' | 'delete';

function Loaded({ exam }: { exam: ExamDetail }) {
  const { tab = 'paper' } = useSearch({ from: '/app/exams/$examId' });
  const navigate = useNavigate();
  const [ask, setAsk] = useState<Ask | null>(null);
  const [editing, setEditing] = useState(false);
  const { setExam } = useExamCache(exam.id);
  const ready = exam.readyCount === exam.questionCount;
  const show = (t: string) =>
    navigate({
      to: '/exams/$examId',
      params: { examId: exam.id },
      search: { tab: t === 'paper' ? undefined : (t as 'students' | 'results') },
      replace: true,
    });

  return (
    <Page
      title={exam.name}
      back="/exams"
      subtitle={
        <span className="flex flex-wrap items-center gap-2">
          {new Date(exam.date + 'T00:00:00').toLocaleDateString('en-IN', {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
          })}{' '}
          · {exam.batchNames.join(', ')} · {exam.durationMin} min ·{' '}
          {exam.questionCount * exam.marksCorrect} marks
          <ExamStatusBadge e={exam} />
        </span>
      }
      actions={
        <>
          {exam.status !== 'live' && (
            <Button variant="danger" aria-label="Delete exam" onClick={() => setAsk('delete')}>
              <Trash2 className="size-4" />
            </Button>
          )}
          {exam.status === 'draft' && (
            <Button variant="secondary" onClick={() => setEditing(true)}>
              <Settings className="size-4" /> Settings
            </Button>
          )}
          {exam.status === 'live' && (
            <Button variant="danger" onClick={() => setAsk('end')}>
              <Square className="size-4" /> End exam
            </Button>
          )}
          {exam.status === 'ended' && (
            <Button
              variant={exam.resultsReleased ? 'secondary' : 'primary'}
              onClick={() => setAsk('release')}
            >
              {exam.resultsReleased ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              {exam.resultsReleased ? 'Hide results' : 'Show results to students'}
            </Button>
          )}
          {(exam.status === 'draft' || (exam.status === 'ended' && !exam.resultsReleased)) && (
            <Button
              variant={exam.status === 'draft' ? 'accent' : 'secondary'}
              disabled={!ready}
              title={ready ? undefined : 'Finish all questions first'}
              onClick={() => setAsk('start')}
            >
              <Play className="size-4" /> {exam.status === 'draft' ? 'Start exam' : 'Open again'}
            </Button>
          )}
        </>
      }
    >
      <div className="mb-4">
        <Tabs
          value={tab}
          onChange={show}
          items={[
            { value: 'paper', label: 'Question paper' },
            { value: 'students', label: 'Students & PINs', count: exam.students },
            { value: 'results', label: 'Results' },
          ]}
        />
      </div>
      {tab === 'paper' ? (
        <PaperTab exam={exam} />
      ) : tab === 'students' ? (
        <StudentsTab exam={exam} />
      ) : (
        <ResultsTab exam={exam} />
      )}
      {editing && (
        <ExamForm
          exam={exam}
          onClose={() => setEditing(false)}
          onSaved={(e) => {
            setExam(e);
            setEditing(false);
          }}
        />
      )}
      {ask && (
        <Confirm
          exam={exam}
          ask={ask}
          onClose={() => setAsk(null)}
          onStarted={() => show('students')}
        />
      )}
    </Page>
  );
}

function Confirm({
  exam,
  ask,
  onClose,
  onStarted,
}: {
  exam: ExamDetail;
  ask: Ask;
  onClose: () => void;
  onStarted: () => void;
}) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const { setExam } = useExamCache(exam.id);
  const candidates = useCandidates(exam);
  const writing = candidates.data?.filter((c) => c.phase === 'writing').length ?? 0;
  const out = exam.resultsReleased;
  const text = {
    start: {
      title: exam.status === 'draft' ? 'Start the exam?' : 'Open the exam again?',
      body: `Students can begin now, and each one gets ${exam.durationMin} minutes from the moment they press Begin. The questions can't be changed after this.${
        exam.status === 'draft'
          ? ' If you have two groups, keep it running until the second group has finished.'
          : ''
      }`,
      button: exam.status === 'draft' ? 'Start exam' : 'Open again',
    },
    end: {
      title: 'End the exam for everyone?',
      body: writing
        ? `${writing} students are still writing. Their papers close now, and the answers saved so far are marked.`
        : 'Nobody is writing now. Students who have not started can no longer begin.',
      button: 'End exam',
    },
    release: {
      title: out ? 'Hide results from students?' : 'Show results to students?',
      body: out
        ? 'Students can no longer see their marks and the answers.'
        : 'Students sign in again with the same PIN to see their marks, rank, every right answer and solution. The exam cannot be opened again while results are out.',
      button: out ? 'Hide results' : 'Show results',
    },
    delete: {
      title: 'Delete this exam?',
      body:
        exam.status === 'draft'
          ? 'All its questions and pictures are removed. This cannot be undone.'
          : 'The exam and its results disappear from the software.',
      button: 'Delete exam',
    },
  }[ask];
  const m = useMutation({
    mutationFn: async (): Promise<ExamDetail | null> => {
      if (ask === 'start') return api.exams.start(exam.id);
      if (ask === 'end') return api.exams.end(exam.id);
      if (ask === 'release') return api.exams.release(exam.id, !out);
      await api.exams.remove(exam.id);
      return null;
    },
    onSuccess: (e) => {
      if (!e) {
        qc.invalidateQueries({ queryKey: ['exams'] });
        toast('Exam deleted');
        return navigate({ to: '/exams' });
      }
      setExam(e);
      qc.invalidateQueries({ queryKey: ['exam-candidates', exam.id] });
      if (ask === 'start') onStarted();
      onClose();
    },
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={text.title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={ask === 'end' || ask === 'delete' ? 'danger' : 'accent'}
            className="flex-1"
            loading={m.isPending}
            onClick={() => m.mutate()}
          >
            {text.button}
          </Button>
        </>
      }
    >
      <p className="text-sm text-ink-2">{text.body}</p>
      {m.isError && (
        <p role="alert" className="mt-3 rounded-lg bg-bad-50 px-3 py-2 text-sm text-bad">
          {m.error instanceof ApiError ? m.error.message : 'Something went wrong. Try again.'}
        </p>
      )}
    </Modal>
  );
}
