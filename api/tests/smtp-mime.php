<?php

declare(strict_types=1);

require __DIR__ . '/../src/autoload.php';

use App\Support\SmtpMailer;

$failures = [];

function check(bool $condition, string $name, array &$failures): void
{
    echo ($condition ? 'ok   ' : 'FAIL ') . $name . "\n";

    if (!$condition) {
        $failures[] = $name;
    }
}

function captureMessage(
    string $body,
    ?array $attachment,
    array &$failures,
    string $label
): string {
    $dir = sys_get_temp_dir() . '/crm7_smtp_' . bin2hex(random_bytes(6));
    mkdir($dir, 0777, true);
    $portFile = $dir . '/port';
    $messageFile = $dir . '/message.eml';
    $stdout = $dir . '/stdout';
    $stderr = $dir . '/stderr';

    $command = escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg(__DIR__ . '/smtp-sink-fixture.php')
        . ' ' . escapeshellarg($portFile) . ' ' . escapeshellarg($messageFile);
    $process = proc_open($command, [
        0 => ['pipe', 'r'],
        1 => ['file', $stdout, 'w'],
        2 => ['file', $stderr, 'w'],
    ], $pipes);
    fclose($pipes[0]);

    $port = 0;
    for ($i = 0; $i < 100; $i++) {
        if (is_file($portFile)) {
            $port = (int) file_get_contents($portFile);
            if ($port > 0) {
                break;
            }
        }
        usleep(50000);
    }
    check($port > 0, $label . ': sink слушает порт', $failures);
    if ($port === 0) {
        proc_terminate($process);
        proc_close($process);
        return '';
    }

    $mailer = new SmtpMailer([
        'host' => '127.0.0.1',
        'port' => $port,
        'encryption' => 'none',
        'username' => 'sinkuser',
        'password' => 'sinkpass',
        'from' => 'crm7-test@example.test',
        'from_name' => 'CRM7 Test',
    ]);

    try {
        $mailer->send(
            'crm7-test@example.test',
            'CRM7 Test',
            'recipient@example.test',
            ['plain' => 'CRM7 plain', 'multipart' => 'CRM7 multipart'][$label] ?? ('CRM7 ' . $label),
            $body,
            $attachment
        );
        check(true, $label . ': SMTP send без исключения', $failures);
    } catch (Throwable $exception) {
        check(false, $label . ': SMTP send без исключения (' . $exception->getMessage() . ')', $failures);
    }

    $status = proc_close($process);
    check($status === 0, $label . ': sink завершился корректно', $failures);

    $raw = is_file($messageFile) ? (string) file_get_contents($messageFile) : '';

    foreach ([$portFile, $messageFile, $stdout, $stderr] as $file) {
        @unlink($file);
    }
    @rmdir($dir);

    return $raw;
}

function splitMessage(string $raw): ?array
{
    $pos = strpos($raw, "\r\n\r\n");
    if ($pos === false) {
        return null;
    }

    return ['headers' => substr($raw, 0, $pos), 'body' => substr($raw, $pos + 4)];
}

// ---------------------------------------------------------------------------
// A. Обычное письмо без вложения
// ---------------------------------------------------------------------------
$plainBody = 'Это тестовое письмо.';
$raw = captureMessage($plainBody, null, $failures, 'plain');
$parts = splitMessage($raw);
check($parts !== null, 'A1: найден разделитель CRLF CRLF между заголовками и телом', $failures);

if ($parts !== null) {
    check(str_contains($parts['headers'], 'MIME-Version: 1.0'), 'A2: MIME-Version в заголовках', $failures);
    check(str_contains($parts['headers'], 'Content-Type: text/plain; charset=UTF-8'), 'A3: Content-Type text/plain', $failures);
    check(str_contains($parts['headers'], 'Content-Transfer-Encoding: 8bit'), 'A4: Content-Transfer-Encoding 8bit', $failures);
    check(!str_contains($raw, 'multipart/mixed') && !str_contains($raw, 'boundary='), 'A5: письмо не multipart', $failures);
    check($parts['body'] === $plainBody . "\r\n", 'A6: тело начинается сразу после разделителя', $failures);
    check(substr_count($raw, "\r\n\r\n") === 1, 'A7: ровно один разделитель, нет двойного CRLF', $failures);
}

// ---------------------------------------------------------------------------
// B/C. Multipart с вложением CSV / XLSX / PDF
// ---------------------------------------------------------------------------
$attachments = [
    'csv' => ['name' => 'Заявки 2026-11-21.csv', 'mime' => 'text/csv; charset=UTF-8',
              'content' => "Номер;Статус\nREQ-1;Новая\n"],
    'xlsx' => ['name' => 'Заявки 2026-11-21.xlsx',
               'mime' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
               'content' => "PK\x03\x04\x14\x00\x06\x00\x08\x00binary-xlsx-content"],
    'pdf' => ['name' => 'Заявки 2026-11-21.pdf', 'mime' => 'application/pdf',
              'content' => "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n"],
];

foreach ($attachments as $type => $spec) {
    $label = 'attach_' . $type;
    $description = "Во вложении — «{$spec['name']}».";
    $raw = captureMessage($description, [
        'file_name' => $spec['name'],
        'content' => $spec['content'],
        'mime' => $spec['mime'],
    ], $failures, $label);
    $parts = splitMessage($raw);
    check($parts !== null, "B1.$type: разделитель CRLF CRLF после верхних заголовков", $failures);
    if ($parts === null) {
        continue;
    }

    check(str_contains($parts['headers'], 'MIME-Version: 1.0'), "B2.$type: MIME-Version", $failures);
    check((bool) preg_match('/Content-Type: multipart\/mixed; boundary="crm-[0-9a-f]{24}"/', $parts['headers'], $m), "B3.$type: Content-Type multipart/mixed с boundary", $failures);
    if (!isset($m[0])) {
        continue;
    }
    preg_match('/boundary="([^"]+)"/', $parts['headers'], $bm);
    $boundary = $bm[1] ?? '';
    check(str_starts_with($parts['body'], '--' . $boundary . "\r\n"), "B4.$type: первая MIME-part после разделителя", $failures);
    check(substr_count($parts['body'], '--' . $boundary) === 3, "B5.$type: ровно три границы parts", $failures);
    check(str_ends_with(rtrim($parts['body'], "\r\n"), '--' . $boundary . '--'), "B6.$type: closing boundary последняя", $failures);
    check(str_contains($parts['body'], 'Content-Type: ' . $spec['mime'] . '; name="'), "B7.$type: Content-Type вложения", $failures);
    check(str_contains($parts['body'], 'Content-Transfer-Encoding: base64'), "B8.$type: base64 вложения", $failures);
    check(str_contains($parts['body'], 'filename*=UTF-8\'\'' . rawurlencode($spec['name'])), "B9.$type: RFC5987 имя файла", $failures);

    $marker = '--' . $boundary . "\r\n"
        . 'Content-Type: ' . $spec['mime'] . '; name="';
    $start = strpos($parts['body'], $marker);
    check($start !== false, "B10.$type: найдены заголовки части вложения", $failures);
    if ($start === false) {
        continue;
    }
    $afterHeaders = strpos($parts['body'], "\r\n\r\n", $start);
    $closing = strpos($parts['body'], "\r\n--" . $boundary . "--", (int) $afterHeaders);
    check($afterHeaders !== false && $closing !== false, "B11.$type: границы base64-блока", $failures);
    if ($afterHeaders === false || $closing === false) {
        continue;
    }
    $base64 = substr($parts['body'], $afterHeaders + 4, $closing - ($afterHeaders + 4));
    $decoded = base64_decode($base64, true);
    check($decoded === $spec['content'], "C.$type: SHA-256/байты вложения совпадают с исходным content", $failures);
    check(hash('sha256', (string) $decoded) === hash('sha256', $spec['content']), "C.$type: SHA-256 совпадает", $failures);
}

if ($failures !== []) {
    fwrite(STDERR, sprintf("\nНеудавшихся проверок: %d\n", count($failures)));
    exit(1);
}

echo "\nВсе MIME unit-тесты SmtpMailer пройдены\n";
