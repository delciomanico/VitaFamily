-- ADR-042 (revalidação periódica): última vez que a inscrição na Ordem foi reconfirmada (nulo = só a validação inicial).
ALTER TABLE professionals ADD COLUMN order_checked_at timestamptz;
