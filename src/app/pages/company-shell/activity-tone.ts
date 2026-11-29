export type ActivityTone = 'comment' | 'call' | 'callback' | 'assign' | 'status' | 'task' | 'other';

/** Which icon and color an activity gets, for lead and cold-call kinds alike. */
export function activityTone(kind: string): ActivityTone {
  if (/note/.test(kind)) return 'comment';
  if (/follow_up/.test(kind)) return 'callback';
  if (/assign|routed/.test(kind)) return 'assign';
  if (/call/.test(kind)) return 'call';
  if (/task/.test(kind)) return 'task';
  if (/status|stage|converted/.test(kind)) return 'status';
  return 'other';
}
