-- ADR-042: ocorrência para intervenção manual quando a Ordem não responde ou o n.º deixa de aparecer na revalidação (nunca cancela o perfil).
ALTER TABLE professionals
  ADD COLUMN order_alert_at timestamptz,
  ADD COLUMN order_alert_reason text,
  ADD CONSTRAINT professionals_order_alert_check CHECK ((order_alert_at IS NULL) = (order_alert_reason IS NULL) AND (order_alert_reason IS NULL OR order_alert_reason IN ('NOT_FOUND', 'NO_RESPONSE')));
