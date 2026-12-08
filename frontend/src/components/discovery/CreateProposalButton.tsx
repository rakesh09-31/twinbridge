interface CreateProposalButtonProps {
  loading?: boolean;
  created?: boolean;
  onCreateProposal: () => void;
}

export function CreateProposalButton({
  loading = false,
  created = false,
  onCreateProposal,
}: CreateProposalButtonProps) {
  return (
    <button
      type="button"
      disabled={loading || created}
      onClick={onCreateProposal}
      className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
        created
          ? 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
          : 'border border-[#EC45F5]/50 bg-[#EC45F5]/15 text-[#EC45F5] hover:bg-[#EC45F5]/25'
      } disabled:cursor-not-allowed disabled:opacity-60`}
    >
      {created ? 'Proposal Sent to Approvals' : loading ? 'Creating…' : 'Create Proposal'}
    </button>
  );
}
