import { track } from './service';

// Fire-and-forget `feature_used` events, at most once per feature per tab
// session, so high-frequency UI actions (search, opening a collection) don't
// flood the analytics queue. Payloads carry only a feature label — never
// user content.
const fired = new Set<string>();

export function trackFeature(feature: string): void {
  if (fired.has(feature)) return;
  fired.add(feature);
  void track('feature_used', { feature });
}
