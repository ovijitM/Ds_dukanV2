import { ShieldAlert } from 'lucide-react';
import { Card, CardContent } from './card';

export function AccessDenied({ requiredPermission }: { requiredPermission?: string }) {
  return (
    <Card className="border-red-200 bg-red-50/40">
      <CardContent className="flex items-start gap-3 py-6">
        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
        <div>
          <h2 className="text-sm font-semibold text-red-900">Access denied</h2>
          <p className="mt-1 text-xs text-red-700">
            Your current role lacks permission to view or modify this page
            {requiredPermission ? ` (${requiredPermission})` : ''}.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
