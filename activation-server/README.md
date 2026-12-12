# Сервер активации Oi-Orda (лицензии v5, «код класса»)

Один код класса = N мест (компьютеров) на период. Каждый ПК активируется **один
раз**, онлайн или через флешку, дальше работает **без интернета** до конца срока.
Подробно о модели защиты — `product-core/ECOSYSTEM.md`, §6a.

Зависимости: Python 3.10+, `cryptography` (через `product-core`). Без веб-фреймворков.
Хранилище — SQLite-файл `activation.db`.

## 1. Ключи (один раз, на машине разработчика)

```bash
cd product-core
python -m product_core.keygen server-keys 9 --years 1 -o server.keys
```

- `server.keys` — ключ сервера, **заверенный** корневым ключом `ecosystem.keys`
  на 1 год, плюс ключи контента указанных продуктов. Корневого ключа внутри **нет**.
- Через год (или при утечке) выпустите новый `server.keys`. Программы обновлять не
  нужно: они доверяют корню, а не конкретному ключу сервера.
- Выданные лицензии продолжают работать до своего срока и после истечения
  сертификата.

## 2. Коды классов (продавец)

```bash
cd activation-server
python server.py create --product 9 --client 12 --school "СОШ №12, Караганда" \
       --seats 25 --expires 2027-06-30 --write-key class.key
python server.py list
python server.py show  ABCD-EFGH-…            # какие ПК заняли места
python server.py set   ABCD-…  --seats 30      # докупили места
python server.py set   ABCD-…  --expires 2028-06-30   # продление
python server.py release ABCD-… 7              # освободить место 7 (сломался ПК)
python server.py set   ABCD-…  --revoke        # отозвать код
```

`--expires` — последний день действия включительно, по времени Казахстана (UTC+5).

**Перенос мест ограничен** (`--transfers`, по умолчанию 3). Освобождённый ПК
продолжит работать офлайн до конца своего срока: он больше не выходит в интернет,
поэтому отозвать его невозможно. Освобождайте место, только если ПК действительно
сломан или списан.

## 3. Как школа активирует класс

| Сценарий | Что делает школа |
|---|---|
| **QR-код** (основной) | Ставят программу, открывают её и показывают QR-код камере — активация через интернет. QR делаете вы: откройте `tools/class-qr.html` (двойной щелчок, офлайн), вставьте код класса → «Сохранить картинку» → отправьте школе. В QR лежит только сам код класса. Камеры нет — вкладка «Код класса», код вводят вручную. |
| **Флешка + интернет** | На флешке лежат `Setup.exe` и `class.key`. Установка на каждом ПК — и всё: программа активируется сама. |
| **Тихая установка** (сисадмин) | `Setup.exe /VERYSILENT /CLASSKEY=ABCD-…` на все ПК (скрипт, GPO). |
| **Без интернета** | 1) При установке каждый ПК кладёт на флешку `requests\<ПК>.itreq`. 2) Учитель отправляет папку `requests` вам или загружает её на странице сервера (`/`) → получает **один** `class.itlic`. 3) Кладёт `class.itlic` в корень флешки и запускает программу на каждом ПК (или вставляет флешку до установки — тогда лицензия ставится прямо при установке). |
| **Вручную** | Экран активации: вкладка «Код класса» (онлайн) или «Без интернета» (сохранить запрос / выбрать файл). |

### Пока хостинг не выбран

Работает сценарий «без интернета». Вы получаете папку `requests` от школы и сами
собираете файл:

```bash
python server.py bundle ABCD-EFGH-… ./requests -o class.itlic --keys server.keys
```

## 4. Запуск API

```bash
python server.py serve --keys server.keys --db activation.db --port 8080 --behind-proxy
```

Поставьте перед сервером HTTPS-прокси. Пример для Caddy:

```
activate.oi-orda.kz {
    reverse_proxy 127.0.0.1:8080
}
```

Затем впишите URL в `product.json` продукта: `"activation": {"class_code": true, "server": "https://activate.oi-orda.kz"}` и пересоберите.

API: `POST /v1/activate`, `POST /v1/bundle`, `GET /v1/health`; `GET /` — страница
учителя для сценария «без интернета». Лимиты: 30 запросов в минуту с IP, 20
неверных кодов в час с IP.

**Школьные сети.** Программа ходит через системный прокси Windows, порт 443, один
домен. Если провайдер фильтрует трафик, попросите внести домен в белый список
или используйте сценарий «без интернета».

## 5. Что хранится

- `classes` — коды классов.
- `activations` — место, хэши отпечатка, публичный ключ устройства, имя ПК, IP,
  даты.
- `events` — журнал.

Персональных данных учеников на сервере **нет**. Делайте бэкап `activation.db` и
`server.keys`.

## 6. Где развёрнут (с 2026-12-12)

- Адрес: **https://ka7q3x.83-141-106-36.sslip.io** (вписан в `products/it-lab/product.json`).
  Имя даёт бесплатный DNS sslip.io по IP сервера. Сменится IP — нужен новый адрес и
  пересборка IT Lab; уже активированные ПК продолжат работать.
- Сервер `83.141.106.36`, папка `/opt/oiorda-activation` (Docker, контейнер `oiorda-activation`).
  HTTPS и сертификат даёт общий Caddy этого сервера: блок адреса в конце его Caddyfile.
- Данные: `/opt/oiorda-activation/data/` — `activation.db` и `server.keys` (права 600).
  Копия `server.keys` у владельца вне git. Сертификат ключа сервера действует до 12.12.2027.
- Бэкап базы: `/opt/oiorda-activation/backup.sh` → `data/backups/` (60 дней). В cron пока не включён.

Команды продавца выполняются на сервере внутри контейнера:

```bash
sudo docker exec oiorda-activation python /srv/activation-server/server.py create \
     --product 9 --client 12 --school "СОШ №12, Караганда" --seats 25 --expires 2027-06-30
sudo docker exec oiorda-activation python /srv/activation-server/server.py list
sudo docker exec oiorda-activation python /srv/activation-server/server.py show КОД
```

Обновить код сервера: залить `activation-server/` и `product-core/product_core/` в
`/opt/oiorda-activation/`, затем `cd /opt/oiorda-activation && sudo docker compose up -d --build`.
