import { useMemo } from 'react';
import { useRoute, type Target } from '../../lib/router';

/** The finding this screen was opened from, to pass along on links so that the way back to the review stays. */
export function useReviewTarget(): Target | undefined {
  const finding = useRoute().target?.finding;
  return useMemo(() => (finding ? { finding } : undefined), [finding]);
}
