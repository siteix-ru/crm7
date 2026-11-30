ALTER TABLE `users`
  ADD COLUMN IF NOT EXISTS `CLIENT_TYPE` enum('individual','ip','self_employed','legal') NOT NULL DEFAULT 'individual' AFTER `COMPANY`;
