import { colors, spacing, radius } from "../shared/tokens"

// Тестовые данные: предметная область на реалистичных значениях. Прямо в файле экрана.
const items = [
  { title: "Спроектировать главный экран", done: true },
  { title: "Набросать переходы на доске", done: false },
  { title: "Попросить ассистента добавить экран деталей", done: false },
]

export default UIScreen([
  UIText("Сегодня").style({ fontSize: 28, fontWeight: 700, color: colors.text, mt: spacing.lg }),
  UIText("3 задачи").style({ fontSize: 14, color: colors.muted, mt: spacing.xs }),
  UIColumn(items.map((item) =>
    UIRow([
      UIColumn(item.done ? [ UIText("✓").style({ fontSize: 12, color: colors.text }) ] : []).style({
        width: 22,
        height: 22,
        borderRadius: 11,
        justifyContent: "center",
        alignItems: "center",
        border: item.done ? undefined : `2px solid ${colors.muted}`,
        bgColor: item.done ? colors.accent : undefined,
      }),
      UIText(item.title).style({ fontSize: 16, color: item.done ? colors.muted : colors.text, flexGrow: 1 }),
    ]).style({
      bgColor: colors.card,
      borderRadius: radius.md,
      p: spacing.md,
      gap: spacing.md,
      alignItems: "center",
    }),
  )).style({ gap: spacing.sm, mt: spacing.lg }),
  UISpacer(),
  UIButton([
    UIText("Добавить задачу").style({ fontSize: 16, fontWeight: 600, color: colors.text }),
  ]).style({
    bgColor: colors.accent,
    borderRadius: radius.lg,
    p: spacing.md,
    mb: spacing.lg,
  }).named("add-task"),
]).style({ bgColor: colors.bg, p: spacing.md, pt: "safe-top" })
