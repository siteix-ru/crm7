-- Редактирование и удаление сообщений чата в настраиваемом окне.
ALTER TABLE `chat_messages`
  ADD COLUMN `edited_at` DATETIME NULL AFTER `body`,
  ADD COLUMN `is_deleted` TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `deleted_at` DATETIME NULL;

ALTER TABLE `chat_attachments`
  ADD COLUMN `is_deleted` TINYINT(1) NOT NULL DEFAULT 0;

-- 15 минут — обычное окно редактирования/удаления в чатах; 0 отключает функцию.
INSERT IGNORE INTO `settings` (`key`, `value`) VALUES ('chat.edit_window_minutes', '15');
