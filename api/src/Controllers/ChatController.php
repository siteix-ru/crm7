<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Chat\ChatService;
use App\Http\FileResponse;
use App\Http\HttpException;
use App\Http\Request;
use App\Http\Response;

final class ChatController extends ApiController
{
    public function __construct(private readonly ChatService $service = new ChatService())
    {
        parent::__construct();
    }

    public function index(Request $request): Response
    {
        [$user, $capabilities] = $this->requireChat($request);

        return Response::ok($this->service->threads($user, $capabilities));
    }

    public function start(Request $request): Response
    {
        [$user, $capabilities] = $this->requireChat($request);

        return Response::ok($this->service->start(
            $user,
            $capabilities,
            (int) $request->input('peer_id', 0)
        ));
    }

    public function messages(Request $request, array $params): Response
    {
        [$user, $capabilities] = $this->requireChat($request);

        return Response::ok($this->service->messages(
            $user,
            $capabilities,
            (int) ($params['id'] ?? 0),
            (int) $request->queryParam('after_id', '0'),
            (int) $request->queryParam('request_id', '0') > 0 ? (int) $request->queryParam('request_id', '0') : null
        ));
    }

    public function post(Request $request, array $params): Response
    {
        [$user, $capabilities] = $this->requireChat($request);

        $attachmentIds = $request->input('attachment_ids', []);
        $requestId = (int) $request->input('request_id', 0);

        return Response::ok($this->service->post(
            $user,
            $capabilities,
            (int) ($params['id'] ?? 0),
            (string) $request->input('body', ''),
            is_array($attachmentIds) ? array_map('intval', $attachmentIds) : [],
            $requestId > 0 ? $requestId : null
        ), 201);
    }

    public function editMessage(Request $request, array $params): Response
    {
        [$user, $capabilities] = $this->requireChat($request);
        $messageId = (int) ($params['id'] ?? 0);
        $body = (string) $request->input('body', '');

        $result = $this->service->editMessage($user, $capabilities, $messageId, $body);
        $this->audit($request, $user, 'chat.message.edit', 'chat_message', $messageId, [
            'length' => mb_strlen($body),
        ]);

        return Response::ok($result);
    }

    public function deleteMessage(Request $request, array $params): Response
    {
        [$user, $capabilities] = $this->requireChat($request);
        $messageId = (int) ($params['id'] ?? 0);

        $result = $this->service->deleteMessage($user, $capabilities, $messageId);
        $this->audit($request, $user, 'chat.message.delete', 'chat_message', $messageId);

        return Response::ok($result);
    }

    public function deleteAttachment(Request $request, array $params): Response
    {
        [$user, $capabilities] = $this->requireChat($request);
        $attachmentId = (int) ($params['id'] ?? 0);

        $result = $this->service->deleteAttachment($user, $capabilities, $attachmentId);
        $this->audit($request, $user, 'chat.attachment.delete', 'chat_attachment', $attachmentId);

        return Response::ok($result);
    }

    public function uploadAttachment(Request $request, array $params): Response
    {
        [$user, $capabilities] = $this->requireChat($request);

        return Response::ok(
            $this->service->uploadAttachment(
                $user,
                $capabilities,
                (int) ($params['id'] ?? 0),
                $_FILES['file'] ?? []
            ),
            201
        );
    }

    public function downloadAttachment(Request $request, array $params): FileResponse
    {
        [$user, $capabilities] = $this->requireChat($request);

        $file = $this->service->downloadAttachment($user, $capabilities, (int) ($params['id'] ?? 0));

        return new FileResponse($file['absolute'], $file['name'], $file['mime']);
    }

    public function read(Request $request, array $params): Response
    {
        [$user, $capabilities] = $this->requireChat($request);

        $upTo = (int) ($request->bodyAll()['up_to'] ?? 0);

        return Response::ok($this->service->markRead(
            $user,
            $capabilities,
            (int) ($params['id'] ?? 0),
            $upTo > 0 ? $upTo : null
        ));
    }

    public function unread(Request $request): Response
    {
        [$user, $capabilities] = $this->requireChat($request);

        return Response::ok($this->service->unread($user, $capabilities));
    }

    public function quickReplies(Request $request): Response
    {
        [$user] = $this->requireChat($request);

        return Response::ok($this->service->quickReplies($user));
    }

    private function requireChat(Request $request): array
    {
        [$user, $capabilities] = $this->context($request);

        if (!in_array('chat.use', $capabilities, true)) {
            throw new HttpException(403, 'forbidden', 'Недостаточно прав для работы с чатом');
        }

        return [$user, $capabilities];
    }
}
