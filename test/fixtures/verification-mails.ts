// Verification mails rewritten from common shapes, for measuring the code
// patterns (#113). No real mail content: the services, names, and codes are
// made up. Each sample is the subject and the body, as text or HTML.
export type VerificationSample = {
  name: string;
  subject: string;
  /** Plain text, or HTML when `html` is true. */
  body: string;
  html?: boolean;
  /** The code an agent needs, digits and letters only. */
  code: string;
};

export const VERIFICATION_SAMPLES: readonly VerificationSample[] = [
  {
    name: "English, code after the words",
    subject: "Your Acme verification code",
    body: "Hi,\n\nYour verification code is 482913. It expires in 10 minutes.\n\nAcme",
    code: "482913",
  },
  {
    name: "English, code first",
    subject: "Sign in to Photogram",
    body: "551203 is your Photogram code. Don't share it.",
    code: "551203",
  },
  {
    name: "English, code in the subject only",
    subject: "739204 is your login code",
    body: "Use the code in the subject to finish signing in.",
    code: "739204",
  },
  {
    name: "English, digits split by a space",
    subject: "Confirm your sign-in",
    body: "Enter 739 204 to sign in to Northwind.",
    code: "739204",
  },
  {
    name: "English, digits split by a hyphen",
    subject: "Your one-time passcode",
    body: "Your one-time passcode: 120-456\nIf this wasn't you, ignore this mail.",
    code: "120456",
  },
  {
    name: "English, letters and digits",
    subject: "Security code",
    body: "Your security code: X7K9P2",
    code: "X7K9P2",
  },
  {
    name: "English, prefixed code",
    subject: "Verify your account",
    body: "G-583920 is your verification code.",
    code: "583920",
  },
  {
    name: "English, four digits",
    subject: "Account security code",
    body: "Please use the following security code for the account te***@example.com.\n\nSecurity code: 4721",
    code: "4721",
  },
  {
    name: "English, eight digits",
    subject: "Your OTP",
    body: "Your OTP is 99812345. Valid for 5 minutes.",
    code: "99812345",
  },
  {
    name: "English, a number in the words before the code",
    subject: "Log in to Contoso",
    body: "Your login code (valid for 10 minutes) for account 2026 is 554433.",
    code: "554433",
  },
  {
    name: "English, HTML only, code in its own block",
    subject: "Verify your email",
    html: true,
    body: '<html><body><h1>Verify your email</h1><p>Enter this code:</p><div style="font-size:32px"><b>304918</b></div><p>This code expires in 15 minutes.</p></body></html>',
    code: "304918",
  },
  {
    name: "English, HTML only, digits in separate cells",
    subject: "Your code",
    html: true,
    body: "<table><tr><td>Your verification code</td></tr><tr><td>6</td><td>1</td><td>8</td><td>2</td><td>0</td><td>4</td></tr></table>",
    code: "618204",
  },
  {
    name: "Japanese, full-width colon",
    subject: "【Acme】認証コードのお知らせ",
    body: "認証コード：583021\nこのコードを10分以内に入力してください。",
    code: "583021",
  },
  {
    name: "Japanese, full-width digits",
    subject: "確認コード",
    body: "確認コード：１２３４５６\n心当たりがない場合は、このメールを破棄してください。",
    code: "123456",
  },
  {
    name: "Japanese, one-time password",
    subject: "ワンタイムパスワードのお知らせ",
    body: "ワンタイムパスワードは 8 8 4 2 1 0 ではなく、884210 です。",
    code: "884210",
  },
  {
    name: "Simplified Chinese",
    subject: "验证码",
    body: "您的验证码是 384920，5分钟内有效。",
    code: "384920",
  },
  {
    name: "Traditional Chinese",
    subject: "驗證碼通知",
    body: "您的驗證碼為 482913，請勿告訴他人。",
    code: "482913",
  },
  {
    name: "Korean",
    subject: "인증번호 안내",
    body: "인증번호 [482913]를 입력해 주세요.",
    code: "482913",
  },
  {
    name: "Spanish",
    subject: "Tu código de verificación",
    body: "Tu código de verificación es 205817.",
    code: "205817",
  },
  {
    name: "Portuguese",
    subject: "Código de confirmação",
    body: "Seu código de confirmação é 660192.",
    code: "660192",
  },
  {
    name: "French",
    subject: "Votre code de vérification",
    body: "Votre code de vérification est : 719204",
    code: "719204",
  },
  {
    name: "German, compound word",
    subject: "Ihr Bestätigungscode",
    body: "Ihr Bestätigungscode lautet 418273.",
    code: "418273",
  },
  {
    name: "German, Sicherheitscode",
    subject: "Anmeldung",
    body: "Verwenden Sie den Sicherheitscode 9302 zur Anmeldung.",
    code: "9302",
  },
];
