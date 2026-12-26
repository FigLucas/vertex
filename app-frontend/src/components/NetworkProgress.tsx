import type { SearchProgress } from '../types/network';
import NetworkUsage from './NetworkUsage';

export default function NetworkProgress({ progress }: { progress: SearchProgress | null }) {
  const stage = progress?.stage ?? 'collecting';
  const labels = {
    collecting: 'Collecting all articles from OpenAlex',
    collecting_author: 'Identifying works by the selected authors or institutions',
    collecting_citers: 'Collecting articles citing these works',
    waiting: 'Waiting for OpenAlex',
    building: 'Building connections between articles',
    clustering: 'Identifying and naming network groups',
    transferring: 'Receiving the complete network',
    rendering: 'Preparing the 3D visualization',
  };
  const completed = progress?.completed ?? 0;
  const total = progress?.total;
  const determinate = (stage === 'collecting' || stage === 'collecting_author' || stage === 'waiting') && typeof total === 'number' && total > 0;
  return (
    <div className="network-progress">
      <label htmlFor="network-generation-progress">{labels[stage]}</label>
      <progress id="network-generation-progress" max={determinate ? total : 1} value={determinate ? completed : undefined} />
      <p role="status" aria-live="polite">
        {determinate
          ? `${completed.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} articles · ${(Math.min(1, completed / total) * 100).toLocaleString('en-US', { maximumFractionDigits: 1 })}% collected`
          : stage === 'collecting_citers' ? `${completed.toLocaleString('en-US')} distinct citing articles collected; total still unknown.` : stage === 'collecting' || stage === 'collecting_author' ? 'Checking the total number of results…' : 'Processing…'}
      </p>
      {stage === 'waiting' && progress?.retryAt && (
        <p className="network-wait-message">
          {progress.waitReason === 'new_account' ? 'Pause requested for a new account. ' : 'Temporary pause requested by the API. '}
          Resuming from {new Date(progress.retryAt).toLocaleString('en-US')}.
          {' '}Already collected articles will be retained.
        </p>
      )}
      <NetworkUsage usage={progress?.usage} />
    </div>
  );
}
