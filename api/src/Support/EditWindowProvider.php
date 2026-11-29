<?php

declare(strict_types=1);

namespace App\Support;

interface EditWindowProvider
{
    /** Окно редактирования/удаления сообщений в минутах; 0 — функция отключена. */
    public function chatEditWindowMinutes(): int;
}
