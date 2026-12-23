-- Card bill payments imported as generic Pix/transfer spending: never counted as consumption.
-- Only automatic categories are touched; anything the user or a rule chose stays as is.
UPDATE `transactions` SET `category_id` = 'pagamento-fatura', `needs_review` = false
WHERE `category_source` IN ('pluggy', 'default') AND `amount_cents` < 0
  AND (lower(`description`) LIKE 'pagamento de fatura%' OR lower(`description`) LIKE 'pagamento da fatura%')
  AND EXISTS (SELECT 1 FROM `categories` WHERE `id` = 'pagamento-fatura');
