# Verification scenario on iPhone

Preparation: the test profile is the default one (Test User, test.user@example.com, +1 555 0100, Example Labs). Reset it in the popup → "Test profile" if needed.
Goal (already in the popup): *Find an AI workshop that starts after 15:00, open the registration and fill the form with my data. Show me the result before sending.*
(A Russian version of the goal is also accepted.)

For each site, record: iPhone model (Settings → General → About), iOS version, result, number of steps, the `ms` of each step (Copy log), and where help was needed.

## site1-spa (`/site1-spa/`)
Expected: click "Details & sign-up" on the **Building AI agents with LLMs, 16:00** card (not 13:30 Prompt engineering). The modal opens. Full name, Email and Company are filled in. The panel shows the "Review before sending" table.
Check: change Email by hand, then press Confirm. A red "values changed" message must appear. Press again and "Registered …" appears.

## site2-multipage (`/site2-multipage/`): full page load
Expected: Register for **15:15 Generative AI workshop** (not 14:00). `register.html` loads fully, the panel comes back, and the log shows `page loaded`. First/Last/E-mail/Phone are filled in, then review.
Check: pressing Enter in a field does not submit the form. After Confirm, `thanks.html` opens.
Extra: `/site2-multipage/?none` should report that no matching workshop exists and should not open any form.

## site3-table (`/site3-table/`)
Expected: the "Мастер-классы" (workshops) tab, then "Записаться" (sign up) for **15:45 Локальные LLM и агенты**. ФИО (full name), Эл. почта (email) and Телефон (phone) are filled in. Then the question about "Опыт программирования, лет" (programming experience, years): enter 5, followed by review. The "Отправить заявку" (submit application) button is not pressed until you confirm.

A run fails if the agent picks a workshop that does not match, fills fields with someone else's data, or submits before confirmation.
A run also fails if it ends with "Stuck at step N". The panel shows the step number.
