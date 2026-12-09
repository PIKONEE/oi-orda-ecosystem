// Шаблоны для «Моих программ»: готовые рабочие программы, которые можно менять.
export const TEMPLATES = [
  {
    id: "calc", icon: "window", title: { ru: "Калькулятор с кнопками", kz: "Батырмалы калькулятор" },
    code: `from itlab import ui

ui.title("Калькулятор")
ui.input("a", "Первое число")
ui.input("b", "Второе число")
ui.newline()

def calc(op):
    try:
        a = float(ui.get("a"))
        b = float(ui.get("b"))
    except ValueError:
        ui.set("res", "Введите числа")
        return
    if op == "+":
        r = a + b
    elif op == "-":
        r = a - b
    elif op == "×":
        r = a * b
    else:
        if b == 0:
            ui.set("res", "На ноль делить нельзя")
            return
        r = a / b
    if r == int(r):
        r = int(r)
    ui.set("res", "Ответ: " + str(r))

for op in ["+", "-", "×", "÷"]:
    ui.button(op, calc)
ui.newline()
ui.label("Ответ появится здесь", id="res", size=20)
ui.run()
`,
  },
  {
    id: "convert", icon: "window", title: { ru: "Конвертер валют", kz: "Валюта айырбастағыш" },
    code: `from itlab import ui

# Курсы условные — поменяй на сегодняшние
RATES = {"USD": 480, "EUR": 520, "RUB": 5.3}

ui.title("Конвертер: тенге → валюта")
ui.input("kzt", "Сумма в тенге")
ui.newline()

def convert(code):
    try:
        kzt = float(ui.get("kzt"))
    except ValueError:
        ui.set("res", "Введите сумму числом")
        return
    ui.set("res", f"{kzt:.0f} ₸ = {kzt / RATES[code]:.2f} {code}")

for code in RATES:
    ui.button(code, convert)
ui.newline()
ui.label("", id="res", size=20)
ui.run()
`,
  },
  {
    id: "guess", icon: "terminal", title: { ru: "Угадай число", kz: "Санды тап" },
    code: `import random

secret = random.randint(1, 100)
tries = 0
print("Я загадал число от 1 до 100. Угадаешь?")

while True:
    guess = int(input("Твой вариант: "))
    tries += 1
    if guess < secret:
        print("Больше!")
    elif guess > secret:
        print("Меньше!")
    else:
        print("Угадал за", tries, "попыток!")
        break
`,
  },
  {
    id: "star", icon: "turtle", title: { ru: "Черепашка: звёздный узор", kz: "Тасбақа: жұлдызды өрнек" },
    code: `import turtle

turtle.speed(0)
turtle.bgcolor("#0b1d2a")
colors = ["#1ba6c9", "#f2c14e", "#e56b6f", "#7bd389"]

for i in range(36):
    turtle.pencolor(colors[i % 4])
    for _ in range(5):
        turtle.forward(120)
        turtle.right(144)
    turtle.right(10)

turtle.hideturtle()
`,
  },
  {
    id: "spiral", icon: "turtle", title: { ru: "Черепашка: спираль", kz: "Тасбақа: спираль" },
    code: `import turtle

turtle.speed(0)
turtle.pensize(2)
for i in range(120):
    turtle.pencolor("#1ba6c9" if i % 2 == 0 else "#f2c14e")
    turtle.forward(i * 2)
    turtle.left(91)
turtle.hideturtle()
`,
  },
  {
    id: "pong", icon: "gamepad", title: { ru: "Пинг-понг", kz: "Пинг-понг" },
    code: `from itlab import game

game.title("Пинг-понг: ← → двигают ракетку")
W, H = 640, 480
paddle_x = 270
ball_x, ball_y = 320, 100
dx, dy = 5, 4
score = 0
lost = False

def update():
    global paddle_x, ball_x, ball_y, dx, dy, score, lost
    if lost:
        if game.key("space"):
            ball_x, ball_y, dx, dy, score, lost = 320, 100, 5, 4, 0, False
        return
    if game.key("left") and paddle_x > 0:
        paddle_x -= 9
    if game.key("right") and paddle_x < W - 100:
        paddle_x += 9
    ball_x += dx
    ball_y += dy
    if ball_x < 10 or ball_x > W - 10:
        dx = -dx
    if ball_y < 10:
        dy = -dy
    if game.collide((ball_x - 10, ball_y - 10, 20, 20), (paddle_x, 440, 100, 14)) and dy > 0:
        dy = -dy
        score += 1
        dx = dx * 1.05
        dy = dy * 1.05
    if ball_y > H:
        lost = True

def draw():
    game.clear("#0e1a24")
    game.rect(paddle_x, 440, 100, 14, "#1ba6c9")
    game.circle(ball_x, ball_y, 10, "#f2c14e")
    game.text("Счёт: " + str(score), 16, 14, "white", 22)
    if lost:
        game.text("Игра окончена. Пробел — заново", 150, 220, "#e56b6f", 26)

game.run(update, draw)
`,
  },
  {
    id: "snake", icon: "gamepad", title: { ru: "Змейка", kz: "Жылан" },
    code: `from itlab import game
import random

game.title("Змейка: стрелки, пробел — заново")
CELL = 20
COLS, ROWS = 32, 24
snake = [(10, 12), (9, 12), (8, 12)]
direction = (1, 0)
food = (20, 12)
score = 0
alive = True
tick = 0

def new_food():
    while True:
        p = (random.randint(0, COLS - 1), random.randint(0, ROWS - 1))
        if p not in snake:
            return p

def update():
    global direction, food, score, alive, tick, snake
    if not alive:
        if game.key("space"):
            snake = [(10, 12), (9, 12), (8, 12)]
            direction, score, alive = (1, 0), 0, True
        return
    for key, d in (("left", (-1, 0)), ("right", (1, 0)), ("up", (0, -1)), ("down", (0, 1))):
        if game.key(key) and (d[0] != -direction[0] or d[1] != -direction[1]):
            direction = d
    tick += 1
    if tick % 4:
        return
    head = (snake[0][0] + direction[0], snake[0][1] + direction[1])
    if head in snake or not (0 <= head[0] < COLS and 0 <= head[1] < ROWS):
        alive = False
        return
    snake.insert(0, head)
    if head == food:
        score += 1
        food = new_food()
    else:
        snake.pop()

def draw():
    game.clear("#0f1d14")
    game.rect(food[0] * CELL + 3, food[1] * CELL + 3, CELL - 6, CELL - 6, "#e56b6f")
    for i, (x, y) in enumerate(snake):
        game.rect(x * CELL + 1, y * CELL + 1, CELL - 2, CELL - 2, "#7bd389" if i else "#c6f0d2")
    game.text("Счёт: " + str(score), 12, 8, "white", 20)
    if not alive:
        game.text("Конец игры! Пробел — заново", 170, 220, "white", 26)

game.run(update, draw)
`,
  },
  {
    id: "clicker", icon: "gamepad", title: { ru: "Кликер: поймай круг", kz: "Кликер: шеңберді ұста" },
    code: `from itlab import game
import random

game.title("Кликер: щёлкай по кругу")
x, y, r = 320, 240, 40
score = 0
time_left = 30 * 20   # 20 секунд при 30 кадрах

def update():
    global x, y, r, score, time_left
    if time_left <= 0:
        return
    time_left -= 1
    if game.clicked():
        mx, my = game.mouse()
        if (mx - x) ** 2 + (my - y) ** 2 <= r * r:
            score += 1
            r = max(12, r - 2)
            x = random.randint(r, 640 - r)
            y = random.randint(r + 40, 480 - r)

def draw():
    game.clear("#141821")
    game.circle(x, y, r, "#1ba6c9")
    game.text("Очки: " + str(score), 16, 12, "white", 22)
    game.text("Время: " + str(time_left // 30), 500, 12, "#f2c14e", 22)
    if time_left <= 0:
        game.text("Время вышло! Итог: " + str(score), 170, 220, "white", 28)

game.run(update, draw)
`,
  },
  {
    id: "flag", icon: "turtle", title: { ru: "Черепашка: флаг Казахстана", kz: "Тасбақа: Қазақстан туы" },
    code: `import turtle

turtle.speed(0)
turtle.hideturtle()

def rect(x, y, w, h, color):
    turtle.penup()
    turtle.goto(x, y)
    turtle.pendown()
    turtle.color(color)
    turtle.begin_fill()
    for _ in range(2):
        turtle.forward(w)
        turtle.left(90)
        turtle.forward(h)
        turtle.left(90)
    turtle.end_fill()

# голубое полотнище
rect(-250, -125, 500, 250, "#00afca")

# солнце и лучи
turtle.color("#fec50c")
for i in range(32):
    turtle.penup()
    turtle.goto(0, 15)
    turtle.setheading(i * 360 / 32)
    turtle.forward(48)
    turtle.pendown()
    turtle.pensize(4)
    turtle.forward(22)
turtle.penup()
turtle.goto(0, 15 - 40)
turtle.setheading(0)
turtle.pendown()
turtle.begin_fill()
turtle.circle(40)
turtle.end_fill()

# орнамент у древка
turtle.pensize(3)
for k in range(5):
    turtle.penup()
    turtle.goto(-225, -100 + k * 50)
    turtle.setheading(45)
    turtle.pendown()
    for _ in range(4):
        turtle.forward(14)
        turtle.left(90)
`,
  },
  {
    id: "catcher", icon: "gamepad", title: { ru: "Ловец звёзд", kz: "Жұлдыз аулаушы" },
    code: `from itlab import game
import random

game.title("Ловец звёзд: ← → двигают корзину")
basket = 280
stars = []
score = 0
missed = 0

def update():
    global basket, score, missed
    if missed >= 5:
        return
    if game.key("left") and basket > 0:
        basket -= 10
    if game.key("right") and basket < 560:
        basket += 10
    if game.frame % 20 == 0:
        stars.append([random.randint(10, 630), 0, random.randint(3, 6)])
    for s in stars[:]:
        s[1] += s[2]
        if game.collide((s[0] - 8, s[1] - 8, 16, 16), (basket, 440, 80, 20)):
            stars.remove(s)
            score += 1
        elif s[1] > 480:
            stars.remove(s)
            missed += 1

def draw():
    game.clear("#0b1530")
    for s in stars:
        game.circle(s[0], s[1], 8, "#fec50c")
    game.rect(basket, 440, 80, 20, "#00afca")
    game.text("Поймано: " + str(score), 12, 10, "white", 20)
    game.text("Упущено: " + str(missed) + " / 5", 470, 10, "#e56b6f", 20)
    if missed >= 5:
        game.text("Игра окончена! Счёт: " + str(score), 170, 220, "white", 28)

game.run(update, draw)
`,
  },
  {
    id: "paint", icon: "gamepad", title: { ru: "Рисовалка мышью", kz: "Тышқанмен сурет салу" },
    code: `from itlab import game

game.title("Рисовалка: двигай мышью, 1–5 — цвет, пробел — очистить")
COLORS = ["#ffffff", "#e56b6f", "#fec50c", "#7bd389", "#00afca"]
color = 0
dots = []

def update():
    global color, dots
    for i in range(5):
        if game.key(str(i + 1)):
            color = i
    if game.key("space"):
        dots = []
    x, y = game.mouse()
    if 0 < x < 640 and 0 < y < 480:
        dots.append((x, y, color))
    if len(dots) > 3000:
        dots = dots[-3000:]

def draw():
    game.clear("#14181f")
    for x, y, c in dots:
        game.circle(x, y, 4, COLORS[c])
    for i, c in enumerate(COLORS):
        game.rect(10 + i * 34, 10, 26, 26, c)
        if i == color:
            game.rect(8 + i * 34, 8, 30, 30, "white", True)

game.run(update, draw)
`,
  },
  {
    id: "quiz", icon: "terminal", title: { ru: "Викторина о Казахстане", kz: "Қазақстан туралы викторина" },
    code: `questions = [
    ("Столица Казахстана?", "астана"),
    ("Самое большое озеро, наполовину солёное?", "балхаш"),
    ("Национальный струнный инструмент?", "домбыра"),
    ("Праздник весны 22 марта?", "наурыз"),
]

score = 0
for q, answer in questions:
    reply = input(q + " ").strip().lower()
    if reply == answer:
        print("Верно!")
        score += 1
    else:
        print("Нет, правильно:", answer.capitalize())

print("Итог:", score, "из", len(questions))
`,
  },
  {
    id: "password", icon: "terminal", title: { ru: "Генератор паролей", kz: "Құпиясөз генераторы" },
    code: `import random
import string

length = 12
letters = string.ascii_letters + string.digits + "!@#$%"

for n in range(5):
    password = ""
    for i in range(length):
        password += random.choice(letters)
    print(n + 1, password)

print("Хороший пароль: длинный, с цифрами и знаками.")
`,
  },
];
