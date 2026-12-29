import Handlebars from 'handlebars';

// Inline styles and presentation tables keep the code usable in desktop mail clients.
const render = Handlebars.compile(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{{subject}}</title></head>
<body style="margin:0;background:#f1f5f9;font:16px/1.6 Arial,sans-serif;color:#334155">
<div style="display:none;max-height:0;overflow:hidden">{{preview}} Your code expires in 15 minutes.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9">
<tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;table-layout:fixed;background:#ffffff;text-align:left;border-radius:14px">
<tr><td style="background:#020617;border-radius:14px 14px 0 0;border-bottom:4px solid #5eead4;padding:22px 26px">
<table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td width="66"><img src="https://res.cloudinary.com/dqumfdwvz/image/upload/v1795848824/propertyinsiders_mogp0s.jpg" width="52" height="52" alt="PI" style="display:block;border-radius:8px;background:white;color:#020617"></td>
<td style="font:bold 20px Arial,sans-serif;color:#ffffff">Property Insiders</td>
</tr></table></td></tr>
<tr><td style="padding:30px 26px">
<h1 style="font:bold 26px/1.25 Arial,sans-serif;margin:0 0 14px;color:#0f172a">{{action}}</h1>
<p style="margin:0 0 22px">{{instructions}}</p>
<div style="padding:18px;background:#f0fdfa;border:1px solid #99f6e4;border-radius:10px">
<div style="font:bold 12px Arial,sans-serif;letter-spacing:1px;color:#115e59;margin-bottom:10px">ONE-TIME CODE</div>
<div dir="ltr" style="font:16px/1.6 Consolas,monospace;color:#020617;word-break:break-all;overflow-wrap:anywhere;user-select:all">{{token}}</div>
</div>
<p style="font-size:14px;color:#115e59;margin:12px 0 24px">Expires in <strong>15 minutes</strong>. Only the latest code works.</p>
<p style="margin:0;border-top:1px solid #e2e8f0;padding-top:18px;font-size:14px">{{warning}}</p>
</td></tr></table>
<p style="font:13px/1.6 Arial,sans-serif;color:#475569;margin:20px 0">Property Insiders Commercial Agency Ltd.<br>Building Value, Securing Your Future.</p>
</td></tr></table></body></html>`, { strict: true });

export function passwordEmail(purpose: 'activate' | 'reset', token: string) {
  const activate = purpose === 'activate';
  const action = activate ? 'Activate your account' : 'Reset your password';
  const subject = 'Property Insiders — ' + action;
  const preview = activate ? 'Finish setting up your Property Insiders account.' : 'You requested a password reset.';
  const instructions = 'Copy the entire code into the Property Insiders window where you requested it. ' +
    (activate ? 'Then choose a password to activate your account.' : 'Then choose a new password to sign in.');
  const warning = 'Never share this code. If you did not request it, ignore this email. Your account will remain unchanged.';
  return {
    subject,
    text: [subject, instructions, token, 'Only the latest code works. It expires in 15 minutes.', warning,
      'Property Insiders Commercial Agency Ltd.'].join('\n\n'),
    html: render({ subject, preview, action, instructions, token, warning }),
  };
}
