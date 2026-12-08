import type { NotificationDeliveryStatusResponse } from '../../types/phase11';

interface DeliveryStatusIndicatorProps {
  status: NotificationDeliveryStatusResponse | null;
}

export function DeliveryStatusIndicator({ status }: DeliveryStatusIndicatorProps) {
  if (!status) return null;

  const entries = [
    { name: 'In-App', configured: status.providers.in_app.configured, label: status.providers.in_app.status },
    { name: 'Email (Resend)', configured: status.providers.email.configured, label: status.providers.email.status },
    { name: 'WhatsApp (Meta)', configured: status.providers.whatsapp.configured, label: status.providers.whatsapp.status },
  ];

  return (
    <div className="rounded-2xl border border-[#242424] bg-[#101010] p-4 space-y-3">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
        Provider Configuration Status
      </h3>
      <div className="flex flex-wrap gap-2">
        {entries.map((e) => (
          <span
            key={e.name}
            className={`rounded-full px-3 py-1 text-xs font-semibold ${
              e.configured
                ? 'bg-emerald-500/15 text-emerald-300'
                : 'bg-amber-500/15 text-amber-300'
            }`}
          >
            {e.name}: {e.configured ? 'Configured' : 'Not Configured'}
          </span>
        ))}
      </div>
    </div>
  );
}
