const reasons = {
  "missing": "Нет проверки в дизайн-системе",
  "failed": "Проверка не пройдена",
  "version-mismatch": "Изменилась версия",
  "definition-changed": "Изменилось описание компонента",
  "artifact-changed": "Изменился архив",
  "implementation-changed": "Изменился код компонента",
  "profile-changed": "Изменился цветовой профиль",
  "stale-policy": "Изменились требования",
};

/** A design pass unlocks product testing only. Neither catalog maturity nor usage grants admission. */
export function qualificationLabel(summary, { details = false } = {}) {
  if (!summary) return "Статус проверки неизвестен";
  const ready = summary.reason === "ready" && summary.readyForConsumer === true;
  const status = ready ? "Нужна проверка продукта" :
    reasons[summary.reason] ?? "Статус проверки неизвестен";
  if (!details) return status;
  const next = ready ? "Проверьте в продукте" : "Проверьте в дизайн-системе";
  const checked = summary.checkedVersion ? " · отчёт для " + summary.checkedVersion : "";
  const date = summary.checkedAt ? " от " + summary.checkedAt.slice(0, 10) : "";
  return status + " · версия " + summary.version + checked + date + ". " +
    next + " и отправьте отчёт через design_report_checks. Источник данных — автор отчёта.";
}
