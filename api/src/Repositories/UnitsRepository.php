<?php

declare(strict_types=1);

namespace App\Repositories;

use App\Core\Database;
use PDO;

/** Справочник единиц измерения (миграция 097). */
final class UnitsRepository
{
    /** @return list<array<string, mixed>> */
    public function all(): array
    {
        $stmt = Database::pdo()->query(
            'SELECT code, title, dimension, base_code, factor_to_base, `precision`, `sort`
             FROM units
             ORDER BY `sort` ASC, code ASC'
        );

        return $stmt->fetchAll(PDO::FETCH_ASSOC) ?: [];
    }
}
