import type { RequestUsage } from '../types/network';

export default function NetworkUsage({ usage }: { usage?: RequestUsage }) {
  if (!usage?.requests) return null;
  return (
    <div className="network-usage">
      <span>{usage.requests.toLocaleString('en-US')} {usage.requests === 1 ? 'request' : 'requests'} · {usage.pages.toLocaleString('en-US')} {usage.pages === 1 ? 'page collected' : 'pages collected'}</span>
      <span>{usage.credits === null ? 'Credits not reported by the API' : `${usage.credits.toLocaleString('en-US', { maximumFractionDigits: 4 })} credits reported${usage.creditsComplete ? '' : ' (partial)'}`}</span>
      <small>This run only; not the account total.</small>
    </div>
  );
}
