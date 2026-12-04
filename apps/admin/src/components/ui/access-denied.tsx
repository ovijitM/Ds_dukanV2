import { ShieldAlert } from 'lucide-react';
import { Card, CardContent } from './card';

export function AccessDenied({ requiredPermission }: { requiredPermission?: string }) {
  return (
    <Card className="border-rose-500/30 bg-rose-950/30">
      <CardContent className="flex items-start gap-3 py-6">
        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
        <div>
          <h2 className="text-sm font-semibold text-rose-200">Access denied</h2>
          <p className="mt-1 text-xs text-rose-300/90">
            Your current role lacks permission to view or modify this page
            {requiredPermission ? ` (${requiredPermission})` : ''}.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
