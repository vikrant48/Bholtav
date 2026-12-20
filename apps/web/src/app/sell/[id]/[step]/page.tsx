import { isSellStep } from '@bholtav/validation';
import { notFound } from 'next/navigation';

/** `/sell/{id}/{step}`: the layout's wizard shows the step; unknown steps are not found. */
export default async function SellStepPage({ params }: PageProps<'/sell/[id]/[step]'>) {
  const { step } = await params;
  if (!isSellStep(step)) notFound();
  return null;
}
