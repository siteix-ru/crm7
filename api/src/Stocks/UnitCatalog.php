<?php

declare(strict_types=1);

namespace App\Stocks;

use App\Http\HttpException;
use App\Repositories\UnitsRepository;

/**
 * Каталог единиц: проверка совместимости dimension и вывод коэффициента.
 *
 * Единицы, которых нет в каталоге, не блокируются (BC: свободная строка UNIT):
 * для них остаётся явный sale_to_storage_factor. Каталог — подсказка/валидатор,
 * а не источник истины для пользовательских единиц вроде «уп.».
 */
final class UnitCatalog
{
    /** @var array<string, array{code: string, title: string, dimension: string, factor_to_base: float}>|null */
    private ?array $index = null;

    /** @param list<array<string, mixed>>|null $rows Для изолированных тестов */
    public function __construct(
        private readonly ?UnitsRepository $repository = null,
        ?array $rows = null
    ) {
        if ($rows !== null) {
            $this->index = self::indexRows($rows);
        }
    }

    /** @return list<array<string, mixed>> */
    public function all(): array
    {
        // В изолированном тесте строки внедрены в конструктор — БД не нужна.
        if ($this->index !== null) {
            return array_values($this->index);
        }

        return $this->rows();
    }

    /** @return array{code: string, title: string, dimension: string, factor_to_base: float}|null */
    public function find(string $code): ?array
    {
        return $this->index()[$this->key($code)] ?? null;
    }

    public function factorToBase(string $code): ?float
    {
        return $this->find($code)['factor_to_base'] ?? null;
    }

    /**
     * Единиц хранения в одной единице продажи.
     * null, если хотя бы одной единицы нет в каталоге.
     */
    public function factorBetween(string $sale, string $storage): ?float
    {
        $saleFactor = $this->factorToBase($sale);
        $storageFactor = $this->factorToBase($storage);

        if ($saleFactor === null || $storageFactor === null || $storageFactor <= 0.0) {
            return null;
        }

        $factor = $saleFactor / $storageFactor;

        return is_finite($factor) && $factor > 0.0 ? $factor : null;
    }

    /** Несовместимые единицы из каталога — 422; неизвестные единицы пропускаются. */
    public function assertCompatible(string ...$codes): void
    {
        $dimensions = [];

        foreach ($codes as $code) {
            $unit = $this->find($code);

            if ($unit === null) {
                continue;
            }

            $dimensions[$unit['dimension']] = true;
        }

        if (count($dimensions) > 1) {
            throw new HttpException(
                422,
                'unit_dimension_mismatch',
                'Единицы измерения относятся к разным величинам'
            );
        }
    }

    private function key(string $code): string
    {
        return mb_strtolower(trim($code));
    }

    /** @return list<array<string, mixed>> */
    private function rows(): array
    {
        return ($this->repository ?? new UnitsRepository())->all();
    }

    /**
     * @param list<array<string, mixed>> $rows
     * @return array<string, array{code: string, title: string, dimension: string, factor_to_base: float}>
     */
    private static function indexRows(array $rows): array
    {
        $index = [];

        foreach ($rows as $row) {
            $code = mb_strtolower(trim((string) $row['code']));
            $index[$code] = [
                'code' => (string) $row['code'],
                'title' => (string) $row['title'],
                'dimension' => (string) $row['dimension'],
                'factor_to_base' => (float) $row['factor_to_base'],
            ];
        }

        return $index;
    }

    /**
     * @return array<string, array{code: string, title: string, dimension: string, factor_to_base: float}>
     */
    private function index(): array
    {
        if ($this->index === null) {
            $this->index = self::indexRows($this->rows());
        }

        return $this->index;
    }
}
