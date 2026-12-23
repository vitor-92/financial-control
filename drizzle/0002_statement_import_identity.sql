ALTER TABLE `transactions` ADD `import_format` text;--> statement-breakpoint
ALTER TABLE `transactions` ADD `import_reference` text;--> statement-breakpoint
CREATE UNIQUE INDEX `tx_import_identity_uq` ON `transactions` (`account_id`,`import_format`,`import_reference`);