-- ADR-042 (schema.md §11): validação do profissional pela Ordem dos Médicos de Angola (via automática).
ALTER TYPE validation_action ADD VALUE 'AUTO_APPROVED';

ALTER TABLE professionals
  ADD COLUMN validation_method text,
  ADD COLUMN order_number text,
  ADD COLUMN order_region text,
  ADD COLUMN order_verified_at timestamptz,
  ADD CONSTRAINT professionals_validation_method_check CHECK (validation_method IN ('ORDER_AUTOMATIC', 'MANUAL')),
  ADD CONSTRAINT professionals_order_consistency_check CHECK (
    (validation_method = 'ORDER_AUTOMATIC') = (order_number IS NOT NULL AND order_verified_at IS NOT NULL)
    AND (order_number IS NULL OR validation_method = 'ORDER_AUTOMATIC')
  );

-- Um n.º de Ordem liga-se a uma só conta (sem distinção de maiúsculas: «1234-a» = «1234-A»).
CREATE UNIQUE INDEX professionals_order_number_uidx ON professionals (lower(order_number)) WHERE order_number IS NOT NULL;
