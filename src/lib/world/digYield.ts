/**
 * digYield — what one successful dig step puts in the bag, by the shell the cut
 * went through: the topsoil gives Dirt, the mixed earth below it gives Clay and
 * the Gold Vein gives Gold. Bedrock and the seams in between give nothing.
 */
export function digYieldForShell(shellId: string): 'dirt' | 'clay' | 'gold' | null {
  const id = shellId.replace(/_mirror$/, '');
  if (id === 'grass' || id === 'soil' || id === 'dirt') return 'dirt';
  if (id === 'mixed_earth') return 'clay';
  if (id === 'gold') return 'gold';
  return null;
}
