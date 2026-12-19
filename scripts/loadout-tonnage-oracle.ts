/** Java emits zero when calculated construction mass is unavailable. */
export function isCalculableLoadoutTons(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

export function getOracleFieldName(calculatedField: string): string {
  if (calculatedField === 'loadoutTonnage') return 'loadoutTons';
  // MekBay's jump counts mechanical jump boosters, as MegaMekLab's jump2 does; MegaMekLab's jump is the jump jets alone.
  if (calculatedField === 'jump') return 'jump2';
  return calculatedField === 'jumpJet' ? 'jump' : calculatedField;
}
