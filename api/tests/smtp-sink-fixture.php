<?php

declare(strict_types=1);

/**
 * Минимальный локальный SMTP-sink для unit-тестов SmtpMailer.
 * Принимает одно сообщение и записывает DATA в точном виде (байты CRLF сохраняются).
 * Использование: php smtp-sink-fixture.php <port-file> <message-file>
 */

[$script, $portFile, $messageFile] = array_pad($argv, 3, '');

$server = @stream_socket_server('tcp://127.0.0.1:0', $errno, $errstr);
if ($server === false) {
    fwrite(STDERR, "sink: cannot listen: {$errstr}\n");
    exit(1);
}

$name = (string) stream_socket_get_name($server, false);
$port = (int) substr($name, (int) strrpos($name, ':') + 1);
file_put_contents($portFile, (string) $port);

$client = @stream_socket_accept($server, 15);
if ($client === false) {
    fwrite(STDERR, "sink: accept timeout\n");
    exit(1);
}

fwrite($client, "220 crm7-test-sink ESMTP\r\n");

$inData = false;
$message = '';

while (($line = fgets($client, 8192)) !== false) {
    if ($inData) {
        if ($line === ".\r\n" || $line === ".\n") {
            $inData = false;
            fwrite($client, "250 2.0.0 accepted\r\n");
            continue;
        }

        $message .= $line;
        continue;
    }

    $command = strtoupper(rtrim($line, "\r\n"));

    if (str_starts_with($command, 'EHLO') || str_starts_with($command, 'HELO')) {
        fwrite($client, "250-crm7-test-sink\r\n250 AUTH LOGIN\r\n");
    } elseif (str_starts_with($command, 'AUTH LOGIN')) {
        fwrite($client, '334 ' . base64_encode('Username:') . "\r\n");
        fgets($client, 515);
        fwrite($client, '334 ' . base64_encode('Password:') . "\r\n");
        fgets($client, 515);
        fwrite($client, "235 2.7.0 authenticated\r\n");
    } elseif (str_starts_with($command, 'MAIL FROM') || str_starts_with($command, 'RCPT TO')) {
        fwrite($client, "250 2.1.0 ok\r\n");
    } elseif ($command === 'DATA') {
        $inData = true;
        fwrite($client, "354 send data\r\n");
    } elseif ($command === 'QUIT') {
        fwrite($client, "221 bye\r\n");
        break;
    } elseif ($command === 'RSET' || $command === 'NOOP') {
        fwrite($client, "250 2.0.0 ok\r\n");
    } else {
        fwrite($client, "250 2.0.0 ok\r\n");
    }
}

fclose($client);
fclose($server);
file_put_contents($messageFile, $message);
