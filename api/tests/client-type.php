<?php

declare(strict_types=1);

use App\Clients\ClientTypes;

require __DIR__ . '/../src/autoload.php';

$failures = 0;

function check(bool $condition, string $message): void
{
    global $failures;

    if (!$condition) {
        echo "FAIL: {$message}\n";
        $failures++;
    }
}

check(ClientTypes::normalize('unknown') === ClientTypes::INDIVIDUAL, 'неизвестный тип → физлицо');
check(ClientTypes::title(ClientTypes::IP) === 'ИП', 'подпись ИП');
check(ClientTypes::validate('individual', 'Иван', '', '') === null, 'физлицо без реквизитов');
check(ClientTypes::validate('ip', 'Иван', '', '123456789012') === null, 'ИП с 12-значным ИНН');
check(ClientTypes::validate('ip', 'Иван', '', '1234567890') !== null, 'ИП с 10-значным ИНН');
check(ClientTypes::validate('legal', 'Иван', 'ООО Ромашка', '1234567890') === null, 'юрлицо с компанией и ИНН');
check(ClientTypes::validate('legal', 'Иван', '', '1234567890') !== null, 'юрлицо без компании');
check(ClientTypes::validate('legal', 'Иван', 'ООО', '123456789012') !== null, 'юрлицо с 12-значным ИНН');

if ($failures > 0) {
    echo "client type: {$failures} failure(s)\n";
    exit(1);
}

echo "ALL OK\n";
