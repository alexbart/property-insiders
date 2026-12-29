// Public listing publication does not establish contract approval.
export function previewListingFee(
  contract: { id: string; approved: boolean },
  previouslyChargedContractIds: ReadonlySet<string>,
) {
  const id = contract.id.trim();
  if (!id || id !== contract.id) throw new RangeError('Invalid listing contract ID');
  return {
    contractId: id,
    eligible: contract.approved === true && !previouslyChargedContractIds.has(id),
    postingEnabled: false as const,
  };
}
