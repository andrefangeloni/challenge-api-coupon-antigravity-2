# Discount Coupon API

API REST em Node.js + TypeScript (Fastify + Zod + SQLite) para criação, validação e resgate seguro de cupons de desconto.

## Requisitos

- Node.js 20+ (testado com v24)
- npm

## Como rodar

```bash
npm install
```

### Modo desenvolvimento (hot-reload)

```bash
npm run dev
```

### Build e produção

```bash
npm run build
npm start
```

Variáveis de ambiente opcionais:
- `PORT` (padrão: `3000`)
- `HOST` (padrão: `0.0.0.0`)
- `DB_PATH` (padrão: `./data/coupons.db`)

### Testes e checagem de tipos

```bash
npm test
npm run typecheck
```

## Endpoints

| Método | Rota | Descrição |
| --- | --- | --- |
| `GET` | `/health` | Healthcheck da API e do SQLite |
| `POST` | `/coupons` | Cria um cupom (`percentage` ou `fixed`) |
| `GET` | `/coupons` | Lista cupons (filtro opcional `?active=true\|false`) |
| `GET` | `/coupons/:code` | Busca cupom por código |
| `PATCH` | `/coupons/:code` | Ativa/desativa um cupom (`{ "isActive": boolean }`) |
| `POST` | `/coupons/preview` | Simula cálculo de desconto sem consumir usos |
| `POST` | `/coupons/redeem` | Resgata um ou mais cupons para um pedido |
| `GET` | `/orders/:orderId` | Consulta resumo de descontos e resgates de um pedido |

### Exemplo rápido (`curl`)

```bash
# Criar cupom percentual de 10%
curl -s -X POST http://localhost:3000/coupons \
  -H 'content-type: application/json' \
  -d '{
    "code": "SAVE10",
    "type": "percentage",
    "value": 10,
    "expiresAt": "2026-12-31T23:59:59Z",
    "maxUsesTotal": 100,
    "maxUsesPerUser": 1
  }'

# Resgatar cupom em um pedido
curl -s -X POST http://localhost:3000/coupons/redeem \
  -H 'content-type: application/json' \
  -d '{
    "orderId": "order-123",
    "userId": "user-1",
    "orderTotal": 150.00,
    "couponCodes": ["SAVE10"]
  }'
```

## Regras implementadas

- **Validade e status**: suporta `startsAt` opcional, `expiresAt` obrigatório (ISO 8601 com timezone) e flag `isActive`.
- **Limites**: controla `maxUsesTotal` e `maxUsesPerUser`.
- **Combinação de cupons**: cupons `fixed` podem ser combinados entre si e com até **1 cupom `percentage`**; dois cupons `percentage` no mesmo pedido (na mesma requisição ou em chamadas sequenciais para o mesmo `orderId`) são rejeitados com `409`. Cupons percentuais incidem sobre o total original do pedido antes dos descontos fixos.
- **Total nunca negativo**: valores monetários são convertidos para centavos inteiros e o desconto é limitado ao saldo restante do pedido (`finalTotal >= 0`).
- **Segurança em concorrência**: o resgate executa em transação SQLite `BEGIN IMMEDIATE` (WAL + `busy_timeout`), combinada com `UPDATE ... WHERE used_count < max_uses_total` e constraints `CHECK` e `UNIQUE (order_id, coupon_id)` no banco, impedindo resgates duplicados mesmo sob requisições simultâneas para o último uso disponível.
