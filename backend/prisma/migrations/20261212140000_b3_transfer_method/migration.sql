-- B3: additive payment method (Bancolombia / transferencia). No row is updated.
ALTER TYPE "PayMethod" ADD VALUE IF NOT EXISTS 'Transferencia';
