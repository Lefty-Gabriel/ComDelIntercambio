-- Introductory material. Access is assigned through the usual enrollments.
insert into courses.courses (id, title, description, content_type, category, level)
values (
  'c21a40fb-5a60-43b9-b032-6388ff8da59a',
  'Habilidades empresariales y emprendimiento',
  'Pon a prueba una idea, calcula sus costos y prepara una presentación breve para tu primer cliente.',
  'course', 'Habilidades empresariales', 'Introductorio'
);

insert into courses.course_modules (id, course_id, title, position)
values
  ('9ac8d1dc-7569-4385-ba13-2baf33f8f129', 'c21a40fb-5a60-43b9-b032-6388ff8da59a', 'Validación de una idea de negocio', 0),
  ('c1f55ed4-85bb-459c-bea7-773cf3ce1efc', 'c21a40fb-5a60-43b9-b032-6388ff8da59a', 'Costos, precios y punto de equilibrio', 1),
  ('1f7e0d71-2937-4716-831b-210bb411e8a3', 'c21a40fb-5a60-43b9-b032-6388ff8da59a', 'Comunicación y primeras ventas', 2);

insert into courses.lessons (module_id, title, summary, content_text, duration_minutes, position, is_published)
values
  ('9ac8d1dc-7569-4385-ba13-2baf33f8f129',
   'Del problema a una primera prueba',
   'Identifica a quién quieres ayudar y reúne evidencia antes de invertir en una solución.',
   $lesson$Una propuesta de valor explica a quién ayudas, qué problema concreto resuelves y qué mejora puede esperar la persona. Elige primero un grupo que puedas contactar, como pequeños comercios que reciben pedidos por mensajes y pierden tiempo organizándolos.

Escribe tu hipótesis en una frase: «Creo que [grupo] tiene dificultades para [tarea] y hoy lo resuelve con [alternativa]». Entrevista a tres personas de ese grupo. Pídeles que describan la última vez que les pasó, cuánto tiempo les tomó y qué solución usaron. Registra hechos y ejemplos antes de presentar tu idea.

Con lo que escuchaste, prepara una prueba pequeña, como una demostración o un servicio piloto. Define por adelantado qué resultado te haría continuar. Por ejemplo, que dos de las tres personas agenden una prueba de la solución durante la próxima semana.

Ejercicio: entrega tu hipótesis, tres hallazgos de las entrevistas y una decisión. Explica qué cambiarías si la prueba no alcanza el resultado esperado.$lesson$,
   15, 0, true),
  ('c1f55ed4-85bb-459c-bea7-773cf3ce1efc',
   'Cuántas ventas necesitas para cubrir tus costos',
   'Distingue los costos fijos de los variables y estima el punto de equilibrio.',
   $lesson$Los costos fijos se pagan aunque no vendas, como una suscripción mensual. Los costos variables cambian con cada venta, como materiales, comisiones o envío. El margen de contribución por unidad es el precio de venta menos el costo variable de esa unidad.

Ejemplo: vendes un producto en USD 30, cuesta USD 12 producir y entregar cada unidad, y tus costos fijos mensuales son USD 180. Cada venta aporta USD 18 para cubrir los costos fijos. Divide USD 180 entre USD 18: necesitas vender 10 unidades para llegar al punto de equilibrio. Si la división da decimales, redondea al entero superior.

El punto de equilibrio depende de tus supuestos. Si el costo por unidad sube a USD 15 y mantienes el precio, el margen baja a USD 15 y necesitas vender 12 unidades. Compara ese volumen con lo que realmente puedes producir y vender.

Ejercicio: crea una tabla con precio, costo variable, costo fijo y punto de equilibrio de tu idea. Repite el cálculo si el costo variable aumenta un 10 % y describe qué harías para ajustarte.$lesson$,
   20, 0, true),
  ('1f7e0d71-2937-4716-831b-210bb411e8a3',
   'Presenta tu propuesta en 60 segundos',
   'Prepara un mensaje comercial que conecte un problema, una solución y un siguiente paso.',
   $lesson$Una presentación breve puede seguir cuatro pasos: identifica a tu cliente, describe su problema con un ejemplo, explica cómo tu solución lo ayuda y termina con una acción concreta. Usa términos que tu audiencia reconozca y evita prometer resultados que aún no has medido.

Ejemplo: «Ayudo a pequeños comercios que reciben pedidos por mensajes y pierden tiempo al copiarlos manualmente. Organizamos sus pedidos en un registro que pueden revisar desde el teléfono. Esta semana puedes probarlo con cinco pedidos y comparar cuánto tiempo tardas con tu proceso habitual».

Practica con alguien que represente a tu cliente. Pregunta qué entendió, qué le genera dudas y si el siguiente paso le parece razonable. Anota las objeciones repetidas y usa esa información para ajustar tu mensaje y tu prueba.

Ejercicio: escribe una versión de hasta 120 palabras, preséntala en un minuto y registra una pregunta, una objeción y una mejora que incorporarás antes de volver a presentarla.$lesson$,
   15, 0, true);
