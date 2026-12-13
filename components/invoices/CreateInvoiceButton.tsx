"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CreateInvoiceDialog } from "./CreateInvoiceDialog";

export function CreateInvoiceButton({
  currencyCode = "USD",
  taxSeller,
}: {
  currencyCode?: string;
  taxSeller?: {
    name: string;
    gstin: string | null;
    gstStateCode: string | null;
    gstLegalName: string | null;
  };
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button className="cursor-pointer" onClick={() => setOpen(true)}>
        <Plus className="h-4 w-4" />
        New Invoice
      </Button>
      <CreateInvoiceDialog
        open={open}
        onClose={() => setOpen(false)}
        onCreated={() => {
          setOpen(false);
          router.refresh();
        }}
        defaultCurrencyCode={currencyCode}
        taxSeller={taxSeller}
      />
    </>
  );
}
