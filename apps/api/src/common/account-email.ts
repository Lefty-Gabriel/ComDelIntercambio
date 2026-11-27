const brand = 'Comunidad del Intercambio';
const validity = 'El enlace es de un solo uso y vence en una hora.';

const content = {
  recovery: {
    subject: 'Restablece tu contraseña',
    title: 'Recupera tu contraseña',
    message: 'Recibimos una solicitud para restablecer la contraseña de tu cuenta. Usa el botón para elegir una nueva.',
    action: 'Restablecer mi contraseña',
    help: 'Si no solicitaste el cambio, puedes ignorar este correo.',
  },
  invitation: {
    subject: 'Activa tu cuenta',
    title: '¡Te damos la bienvenida!',
    message: 'Ya tienes una cuenta en Comunidad del Intercambio. Crea una contraseña para iniciar sesión con tu correo.',
    action: 'Crear mi contraseña',
    help: 'Para solicitar otra invitación, contacta al administrador de la plataforma.',
  },
};

export function accountEmail(purpose: keyof typeof content, link: URL) {
  const copy = content[purpose];
  const href = link.href.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
  return {
    subject: `${copy.subject} | ${brand}`,
    text: [brand, copy.title, copy.message, link.href, validity, copy.help].join('\n\n'),
    html: `<!doctype html>
<html lang="es">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${copy.subject}</title>
  </head>
  <body style="margin:0;background-color:#f3f6fa;font-family:Arial,sans-serif;color:#111b32;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f3f6fa">
      <tr>
        <td align="center" style="padding:32px 16px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background-color:#fff;border:1px solid #dde6f0;border-radius:20px;">
            <tr>
              <td align="center" bgcolor="#08152f" style="padding:30px 20px;border-radius:19px 19px 0 0;">
                <p style="margin:0;color:#fff;font-size:24px;font-weight:bold;line-height:1.3;">${brand}</p>
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:36px 25px 32px;">
                <h1 style="margin:0;color:#111b32;font-size:28px;line-height:1.2;">${copy.title}</h1>
                <p style="margin:18px 0 24px;color:#465774;font-size:16px;line-height:1.65;">${copy.message}</p>
                <table role="presentation" cellspacing="0" cellpadding="0">
                  <tr>
                    <td align="center" bgcolor="#006d9c" style="border-radius:10px;">
                      <a href="${href}" style="display:inline-block;padding:15px 24px;border-radius:10px;background-color:#006d9c;color:#fff;font-size:16px;font-weight:bold;line-height:1.3;text-decoration:none;">${copy.action}</a>
                    </td>
                  </tr>
                </table>
                <p style="margin:20px 0 0;color:#465774;font-size:14px;line-height:1.5;">${validity}</p>
              </td>
            </tr>
            <tr>
              <td bgcolor="#f8fafd" style="padding:20px 24px;border-top:1px solid #e2eaf4;border-radius:0 0 19px 19px;">
                <p style="margin:0 0 6px;color:#465774;font-size:13px;line-height:1.5;">También puedes copiar este enlace en tu navegador.</p>
                <p style="margin:0;color:#00618c;font-size:13px;line-height:1.5;word-break:break-all;">${href}</p>
                <p style="margin:12px 0 0;color:#465774;font-size:13px;line-height:1.5;">${copy.help}</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`,
  };
}
