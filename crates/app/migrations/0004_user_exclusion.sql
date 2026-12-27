-- Whether the user, and not a rule, decided to hide or show the transaction: rules then leave it alone.
ALTER TABLE `transactions` ADD `excluded_by_user` integer DEFAULT false NOT NULL;
