<?php

declare(strict_types=1);

namespace App\Controllers;

use App\Http\Request;
use App\Http\Response;
use App\Stocks\UnitCatalog;

final class UnitsController extends ApiController
{
    public function __construct(private readonly UnitCatalog $catalog = new UnitCatalog())
    {
        parent::__construct();
    }

    /** Справочник единиц для карточки номенклатуры и подсказок по совместимости. */
    public function index(Request $request): Response
    {
        $this->context($request);

        return Response::ok(['items' => $this->catalog->all()]);
    }
}
