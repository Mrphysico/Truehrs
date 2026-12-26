import React, { useState } from "react";
import {
  ArrowRight,
  ChevronDown,
  Eye,
  EyeOff,
  Globe2,
  Landmark,
  LockKeyhole,
  Mail,
} from "lucide-react";
import { login } from "./api";
import { Modal } from "./modal";
import "./login.css";

const copy = {
  en: {
    heading: (
      <>
        Workforce management
        <br />
        for every shift
      </>
    ),
    caption: "Manage people, attendance and payroll across your sites.",
    welcome: "Welcome to Truehrs",
    title: "Log in to your account",
    intro: "Access your organization’s workforce portal.",
    email: "Email ID",
    address: "Enter your work email",
    password: "Password",
    secret: "Enter your password",
    show: "Show",
    hide: "Hide",
    remember: "Remember me",
    hint: "Save only your email address on this device.",
    forgot: "Forgot password?",
    reset:
      "Contact your HR administrator to reset your password. Provide your work email and employee ID. Never share your password.",
    submit: "Sign in",
    busy: "Signing in…",
    newUser: "New to Truehrs?",
    access: "Get account access",
    info: "Ask your HR administrator to create an account using your work email. If you manage a contractor team, ask them to link your account to your contractor record. Then sign in here.",
    demo: "Back to demo",
    rights: "All rights reserved.",
    invalid: "Incorrect email or password.",
    unavailable: "Unable to sign in. Check your connection and try again.",
  },
  hi: {
    heading: (
      <>
        हर शिफ्ट के लिए
        <br />
        कार्यबल प्रबंधन
      </>
    ),
    caption: "सभी कार्यस्थलों पर कर्मचारियों, उपस्थिति और वेतन का प्रबंधन करें।",
    welcome: "Truehrs में आपका स्वागत है",
    title: "अपने खाते में लॉग इन करें",
    intro: "अपने संगठन के कार्यबल पोर्टल पर जाएँ।",
    email: "ईमेल आईडी",
    address: "कार्यालय का ईमेल दर्ज करें",
    password: "पासवर्ड",
    secret: "पासवर्ड दर्ज करें",
    show: "दिखाएँ",
    hide: "छिपाएँ",
    remember: "मुझे याद रखें",
    hint: "इस डिवाइस पर केवल ईमेल पता सहेजें।",
    forgot: "पासवर्ड भूल गए?",
    reset:
      "पासवर्ड रीसेट करने के लिए अपने एचआर प्रशासक को अपना ईमेल और कर्मचारी आईडी दें। अपना पासवर्ड साझा न करें।",
    submit: "लॉग इन करें",
    busy: "लॉग इन हो रहा है…",
    newUser: "Truehrs पर नए हैं?",
    access: "खाता कैसे प्राप्त करें",
    info: "अपने एचआर प्रशासक से कार्यालय के ईमेल पर खाता बनाने के लिए कहें। अगर आप ठेकेदार की टीम संभालते हैं तो खाते को ठेकेदार के रिकॉर्ड से जोड़ने के लिए कहें।",
    demo: "डेमो पर लौटें",
    rights: "सर्वाधिकार सुरक्षित।",
    invalid: "ईमेल या पासवर्ड गलत है।",
    unavailable: "लॉग इन नहीं हो सका। कनेक्शन जाँचें और दोबारा प्रयास करें।",
  },
  mr: {
    heading: (
      <>
        प्रत्येक शिफ्टसाठी
        <br />
        कर्मचारी व्यवस्थापन
      </>
    ),
    caption: "सर्व कार्यस्थळांवरील कर्मचारी, उपस्थिती आणि वेतन व्यवस्थापित करा.",
    welcome: "Truehrs मध्ये आपले स्वागत आहे",
    title: "आपल्या खात्यात लॉग इन करा",
    intro: "आपल्या संस्थेच्या कर्मचारी पोर्टलमध्ये प्रवेश करा.",
    email: "ईमेल आयडी",
    address: "कार्यालयीन ईमेल टाका",
    password: "पासवर्ड",
    secret: "पासवर्ड टाका",
    show: "दाखवा",
    hide: "लपवा",
    remember: "मला लक्षात ठेवा",
    hint: "या डिव्हाइसवर फक्त ईमेल पत्ता जतन करा.",
    forgot: "पासवर्ड विसरलात?",
    reset:
      "पासवर्ड बदलण्यासाठी आपल्या एचआर प्रशासकाला कार्यालयीन ईमेल आणि कर्मचारी आयडी द्या. पासवर्ड कोणालाही सांगू नका.",
    submit: "लॉग इन करा",
    busy: "लॉग इन होत आहे…",
    newUser: "Truehrs वर नवीन आहात?",
    access: "खाते कसे मिळवावे",
    info: "आपल्या एचआर प्रशासकाला कार्यालयीन ईमेल वापरून खाते तयार करण्यास सांगा. आपण कंत्राटदाराचा संघ सांभाळत असल्यास खाते कंत्राटदाराच्या नोंदीशी जोडण्यास सांगा.",
    demo: "डेमोवर परत जा",
    rights: "सर्व हक्क राखीव.",
    invalid: "ईमेल किंवा पासवर्ड चुकीचा आहे.",
    unavailable: "लॉग इन करता आले नाही. कनेक्शन तपासा आणि पुन्हा प्रयत्न करा.",
  },
};
const emailKey = "truehrs.rememberedEmail";
export function Login({ cancel }) {
  const [lang, setLang] = useState(
    () => localStorage.getItem("truehrs.loginLanguage") || "en",
  );
  const [visible, toggle] = useState(false),
    [busy, setBusy] = useState(false),
    [error, fail] = useState(""),
    [help, show] = useState("");
  const t = copy[lang] || copy.en;
  const initial = localStorage.getItem(emailKey) || "";
  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    const data = new FormData(e.currentTarget);
    const email = data.get("email").trim();
    setBusy(true);
    fail("");
    try {
      await login({ email, password: data.get("password") });
      if (data.has("remember")) localStorage.setItem(emailKey, email);
      else localStorage.removeItem(emailKey);
    } catch (err) {
      fail(err.status === 401 ? "invalid" : "unavailable");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="authScreen" lang={lang}>
      <div className="authCard">
        <section className="authPhoto">
          <div className="authBrand">
            <svg viewBox="0 0 36 36" aria-hidden="true">
              <path fill="#0d9488" d="M1 7Q1 3 5 3H35L30 12H1Z" />
              <path fill="#0b766c" d="M12 14H23L17 33H7Z" />
              <path fill="#4ac8ad" d="M25 14H31L27 24H22Z" />
            </svg>
            Truehrs
          </div>
          <div className="authCopy">
            <h2>{t.heading}</h2>
            <p>{t.caption}</p>
          </div>
          <div className="authWave">
            <svg
              viewBox="0 0 900 115"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <path
                fill="#ffb52d"
                d="M0 40 C235 6 235 99 620 45 Q765 12 900 1 V115 H0Z"
              />
              <path
                fill="#102d60"
                d="M0 44 C235 10 245 98 620 53 Q765 25 900 21 V115 H0Z"
              />
            </svg>
            <span>
              © {new Date().getFullYear()} Truehrs. {t.rights}
            </span>
          </div>
        </section>
        <section className="authPanel">
          <div className="authInner">
            <p className="authWelcome">{t.welcome}</p>
            <h1>{t.title}</h1>
            <p className="authIntro">{t.intro}</p>
            <form onSubmit={submit}>
              <div className="authField">
                <label htmlFor="login-email">{t.email}</label>
                <div>
                  <Mail />
                  <input
                    id="login-email"
                    name="email"
                    type="email"
                    defaultValue={initial}
                    autoComplete="username"
                    placeholder={t.address}
                    required
                  />
                </div>
              </div>
              <div className="authField">
                <label htmlFor="login-secret">{t.password}</label>
                <div>
                  <LockKeyhole />
                  <input
                    id="login-secret"
                    name="password"
                    type={visible ? "text" : "password"}
                    autoComplete="current-password"
                    placeholder={t.secret}
                    required
                  />
                  <button
                    type="button"
                    aria-controls="login-secret"
                    aria-label={visible ? t.hide : t.show}
                    title={visible ? t.hide : t.show}
                    onClick={() => toggle(!visible)}
                  >
                    {visible ? <Eye /> : <EyeOff />}
                  </button>
                </div>
              </div>
              <div className="authOptions">
                <label title={t.hint}>
                  <input
                    type="checkbox"
                    name="remember"
                    defaultChecked={!!initial}
                    onChange={(e) => {
                      if (!e.target.checked) localStorage.removeItem(emailKey);
                    }}
                  />
                  {t.remember}
                </label>
                <button type="button" onClick={() => show("forgot")}>
                  {t.forgot}
                </button>
              </div>
              {error && (
                <p className="authError" role="alert">
                  {t[error]}
                </p>
              )}
              <button className="authSubmit" disabled={busy}>
                {busy ? t.busy : t.submit}
                <ArrowRight />
              </button>
            </form>
            <div className="authDivider">{t.newUser}</div>
            <button className="authAccess" onClick={() => show("access")}>
              <Landmark />
              {t.access}
            </button>
            <div className="authFoot">
              {cancel && <button onClick={cancel}>{t.demo}</button>}
              <label>
                <Globe2 />
                <select
                  aria-label="Language"
                  value={lang}
                  onChange={(e) => {
                    setLang(e.target.value);
                    localStorage.setItem(
                      "truehrs.loginLanguage",
                      e.target.value,
                    );
                  }}
                >
                  <option value="en">English</option>
                  <option value="hi">हिन्दी</option>
                  <option value="mr">मराठी</option>
                </select>
                <ChevronDown />
              </label>
            </div>
          </div>
        </section>
      </div>
      {help && (
        <Modal title={t[help]} close={() => show("")}>
          <p>{help === "forgot" ? t.reset : t.info}</p>
        </Modal>
      )}
    </div>
  );
}
