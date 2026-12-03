import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { formatCurrency, formatDateBR } from "@/lib/api";
import { brazilCivilDate } from "@/lib/in-person-monthly";

type Props = {
  open: boolean;
  billing: {
    id: string;
    amount: number;
    due_date: string;
    reference_month: string;
    studentName: string;
  } | null;
  onOpenChange: (open: boolean) => void;
  onConfirmed: () => Promise<void>;
};

export function InPersonPaymentDialog({ open, billing, onOpenChange, onConfirmed }: Props) {
  const [receivedOn, setReceivedOn] = useState(() => brazilCivilDate(new Date()));
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    if (!billing) return;
    setSubmitting(true);
    setError(null);
    try {
      const db = supabase as unknown as {
        rpc: (
          fn: string,
          args: Record<string, unknown>,
        ) => Promise<{ error: { message: string } | null }>;
      };
      const { error: rpcError } = await db.rpc("confirm_in_person_monthly_payment", {
        _billing_id: billing.id,
        _received_on: receivedOn,
        _amount: billing.amount,
        _notes: notes.trim() || null,
      });
      if (rpcError) throw new Error(rpcError.message);
      await onConfirmed();
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível confirmar.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Confirmar recebimento presencial</DialogTitle>
          <DialogDescription>
            Esta confirmação quita somente a competência abaixo. Ela não quita um contrato antecipado nem emite boleto.
          </DialogDescription>
        </DialogHeader>
        {billing ? (
          <div className="space-y-3 text-sm">
            <p><span className="text-muted-foreground">Aluno:</span> {billing.studentName}</p>
            <p><span className="text-muted-foreground">Competência:</span> {formatDateBR(billing.reference_month)}</p>
            <p><span className="text-muted-foreground">Vencimento:</span> {formatDateBR(billing.due_date)}</p>
            <p><span className="text-muted-foreground">Valor devido e recebido:</span> {formatCurrency(Number(billing.amount))}</p>
            <div className="space-y-1">
              <Label htmlFor="received-on">Data efetiva do recebimento</Label>
              <Input id="received-on" type="date" className="min-h-11" value={receivedOn} onChange={(event) => setReceivedOn(event.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="payment-notes">Observações</Label>
              <Textarea id="payment-notes" value={notes} onChange={(event) => setNotes(event.target.value)} />
            </div>
            {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
          </div>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button type="button" className="min-h-11" disabled={!billing || submitting || !receivedOn} onClick={() => void confirm()}>
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : "Confirmar recebimento"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
