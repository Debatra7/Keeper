export type DashboardWidget = {
  id: string;
  type: 'clock' | 'calendar' | 'search' | 'list';
  x: number;
  y: number;
  w: number;
  h: number;
  locked?: boolean;
  sortOrder?: number;
  config: Record<string, unknown>;
};
