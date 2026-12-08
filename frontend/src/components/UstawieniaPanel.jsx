import React, { useState, useEffect, useCallback } from 'react';
import Icon from './Icon.jsx';
import { confirmDialog } from './ConfirmDialog.jsx';
import { api } from '../api.js';
import { startPollingWhenVisible } from '../utils/pollWhenVisible.js';

const SESJE_POLL_INTERVAL_MS = 300000; // 5 min

const ROLE_LABELS = {
  superadmin:            'Superadmin',
  szef:                  'Szef',
  kierownik:             'Kierownik',
  mechanik:              'Mechanik',
  pracownik_gospodarczy: 'Pracownik gospodarczy',
  administrator:         'Administrator',
};

function formatPrzedChwila(iso) {
  const sekundy = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (sekundy < 60) return 'przed chwilą';
  const minuty = Math.floor(sekundy / 60);
  if (minuty < 60) return `${minuty} min temu`;
  const godziny = Math.floor(minuty / 60);
  return `${godziny} godz. temu`;
}

function formatGodzinaLubData(iso) {
  const d = new Date(iso);
  const dzis = new Date();
  const toSamDzien = d.toDateString() === dzis.toDateString();
  const godzina = d.toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
  if (toSamDzien) return godzina;
  return d.toLocaleDateString('pl-PL', { day: 'numeric', month: 'short' }) + ', ' + godzina;
}

// Pola formularza godzin pracy wyciagniete z rekordu uzytkownika (kolumny
// Godz* zwracane przez GET /api/users) - patrz DOMYSLNY_HARMONOGRAM w
// jobTimeUtils.js dla domyslnych wartosci firmowych.
function godzinyDraftZUsera(u) {
  return {
    godzTydzOd: u.GodzTydzOd || '08:00',
    godzTydzDo: u.GodzTydzDo || '17:00',
    godzTydzPrzerwaOd: u.GodzTydzPrzerwaOd ?? '11:00',
    godzTydzPrzerwaMin: u.GodzTydzPrzerwaMin != null ? String(u.GodzTydzPrzerwaMin) : '60',
    // sobota moze byc pusta (== nie pracuje w soboty) - '' zamiast null, zeby dzialalo w <input type="time">
    sobotaPracuje: !!(u.GodzSobOd && u.GodzSobDo),
    godzSobOd: u.GodzSobOd || '08:00',
    godzSobDo: u.GodzSobDo || '14:00',
    godzSobPrzerwaOd: u.GodzSobPrzerwaOd ?? '',
    godzSobPrzerwaMin: u.GodzSobPrzerwaMin != null ? String(u.GodzSobPrzerwaMin) : '0',
  };
}

export default function UstawieniaPanel() {
  const [users, setUsers] = useState([]); // tylko aktywne konta
  const [konta, setKonta] = useState([]); // wszystkie, takze wylaczone
  const [emailDrafts, setEmailDrafts] = useState({});
  const [hasloDrafts, setHasloDrafts] = useState({});
  const [powiadomienia, setPowiadomienia] = useState([]);
  const [przypisania, setPrzypisania] = useState([]);
  const [godzinyDrafts, setGodzinyDrafts] = useState({});
  const [sesje, setSesje] = useState([]);
  const [error, setError] = useState('');
  const [zapisano, setZapisano] = useState('');

  // Aktywnie zalogowani — osobny, czesciej odswiezany polling (nie chcemy
  // odswiezac calego panelu, w tym np. draftow w edytowanych polach, co 10s).
  const refreshSesje = useCallback(async () => {
    try {
      setSesje(await api.getAktywneSesje());
    } catch {
      // Cichy blad — ten panel jest dodatkiem, nie powinien zaslaniac
      // bledow glownych formularzy ponizej (email/haslo/godziny itd.).
    }
  }, []);

  useEffect(() => {
    refreshSesje();
    return startPollingWhenVisible(refreshSesje, SESJE_POLL_INTERVAL_MS);
  }, [refreshSesje]);

  const refresh = useCallback(async () => {
    try {
      const [wszyscy, powRes, przypRes] = await Promise.all([
        api.getWszyscyUsers(),
        api.getPowiadomieniaOdbiorcy(),
        api.getPrzypisaniaPoNaprawie(),
      ]);
      setKonta(wszyscy);
      setUsers(wszyscy.filter(u => u.Aktywny));
      setEmailDrafts(Object.fromEntries(wszyscy.map(u => [u.Id, u.Email || ''])));
      setGodzinyDrafts(Object.fromEntries(wszyscy.map(u => [u.Id, godzinyDraftZUsera(u)])));
      setPowiadomienia(powRes.filter(u => u.Aktywny).map(u => u.Id));
      setPrzypisania(przypRes);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  function pokazZapisano(msg) {
    setZapisano(msg);
    setTimeout(() => setZapisano(''), 2500);
  }

  async function handleZapiszEmail(userId) {
    setError('');
    try {
      await api.setUserEmail(userId, emailDrafts[userId] || '');
      pokazZapisano('Zapisano adres e-mail.');
    } catch (err) {
      setError(err.message);
    }
  }

  // Superadmin recznie ustawia nowe haslo wybranemu uzytkownikowi (np. gdy
  // ktos zapomni swojego) - trafia do backendu zahaszowane (bcrypt), patrz
  // PUT /api/users/:id/password w backend/routes/users.js.
  async function handleZapiszHaslo(userId) {
    setError('');
    const nowe = (hasloDrafts[userId] || '').trim();
    if (nowe.length < 6) {
      setError('Nowe hasło musi mieć co najmniej 6 znaków.');
      return;
    }
    try {
      await api.setUserPassword(userId, nowe);
      setHasloDrafts(d => ({ ...d, [userId]: '' }));
      pokazZapisano('Ustawiono nowe hasło.');
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleZmienAktywnosc(u) {
    setError('');
    if (u.Aktywny && !(await confirmDialog({
      title: `Dezaktywować konto: ${u.FullName}?`,
      message: 'Osoba nie będzie mogła się zalogować i zniknie z tablicy mechaników. Historia zleceń zostaje. Konto można później przywrócić.',
      confirmLabel: 'Dezaktywuj',
    }))) return;
    try {
      await api.setUserAktywny(u.Id, !u.Aktywny);
      await refresh();
      pokazZapisano(u.Aktywny ? 'Konto zdezaktywowane.' : 'Konto przywrócone.');
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleTogglePowiadomienie(userId) {
    const nowa = powiadomienia.includes(userId)
      ? powiadomienia.filter(id => id !== userId)
      : [...powiadomienia, userId];
    setPowiadomienia(nowa);
    setError('');
    try {
      await api.setPowiadomieniaOdbiorcy(nowa);
      pokazZapisano('Zapisano odbiorców powiadomień.');
    } catch (err) {
      setError(err.message);
    }
  }

  // Przypisanie wielu osob do kazdego typu zadania po naprawie.
  async function handleZmienPrzypisanie(typ, userId) {
    setError('');
    const poprzednie = przypisania;
    setPrzypisania(prev => prev.map(p => {
      if (p.Typ !== typ) return p;
      const aktualne = (p.UserIds || (p.UserId ? [p.UserId] : [])).map(Number);
      const nowe = aktualne.includes(userId)
        ? aktualne.filter(id => id !== userId)
        : [...aktualne, userId];
      return { ...p, UserIds: nowe };
    }));

    const aktualnePoZmianie = przypisania.find(p => p.Typ === typ);
    const aktualne = (aktualnePoZmianie?.UserIds || (aktualnePoZmianie?.UserId ? [aktualnePoZmianie.UserId] : [])).map(Number);
    const nowe = aktualne.includes(userId)
      ? aktualne.filter(id => id !== userId)
      : [...aktualne, userId];

    try {
      await api.setPrzypisaniePoNaprawie(typ, nowe);
      pokazZapisano('Zapisano przypisanie wielu osób.');
    } catch (err) {
      setError(err.message);
      setPrzypisania(poprzednie);
    }
  }

  function handleZmienGodziny(userId, pole, wartosc) {
    setGodzinyDrafts(d => ({ ...d, [userId]: { ...d[userId], [pole]: wartosc } }));
  }

  // Zapisuje godziny pracy mechanika (dynamiczny harmonogram uzywany przez
  // pasek uplywu czasu na Tablicy mechanikow - patrz jobTimeUtils.js).
  // Gdy "sobotaPracuje" jest odznaczone, wysylamy null dla godzin soboty -
  // oznacza to, ze mechanik w ogole nie pracuje w tym dniu.
  async function handleZapiszGodziny(userId) {
    setError('');
    const draft = godzinyDrafts[userId];
    if (!draft) return;
    try {
      await api.setGodzinyPracyMechanika(userId, {
        godzTydzOd: draft.godzTydzOd,
        godzTydzDo: draft.godzTydzDo,
        godzTydzPrzerwaOd: Number(draft.godzTydzPrzerwaMin) > 0 ? draft.godzTydzPrzerwaOd : null,
        godzTydzPrzerwaMin: Number(draft.godzTydzPrzerwaMin) || 0,
        godzSobOd: draft.sobotaPracuje ? draft.godzSobOd : null,
        godzSobDo: draft.sobotaPracuje ? draft.godzSobDo : null,
        godzSobPrzerwaOd: draft.sobotaPracuje && Number(draft.godzSobPrzerwaMin) > 0 ? draft.godzSobPrzerwaOd : null,
        godzSobPrzerwaMin: draft.sobotaPracuje ? (Number(draft.godzSobPrzerwaMin) || 0) : 0,
      });
      pokazZapisano('Zapisano godziny pracy.');
    } catch (err) {
      setError(err.message);
    }
  }

  const szefKierownik = users.filter(u => u.Role === 'szef' || u.Role === 'kierownik');
  // Kierownik tez moze miec przydzielone wlasne zlecenia ("Moje zlecenia" /
  // Tablica mechanikow), wiec godziny pracy konfigurujemy dla obu rol.
  const mechanicyIKierownicy = users.filter(u => u.Role === 'mechanik' || u.Role === 'kierownik');

  return (
    <div className="ustawienia-wrap">
      {error && <div className="error-message">{error}</div>}
      {zapisano && <div className="success-message">{zapisano}</div>}

      <section className="panel">
        <h2>Aktywnie zalogowani</h2>
        <p className="panel-hint">
          Osoby z jakąkolwiek aktywnością w aplikacji w ciągu ostatnich 5 minut. Lista odświeża się sama.
        </p>
        {sesje.length === 0 ? (
          <p>Nikt obecnie nie korzysta z aplikacji.</p>
        ) : (
          <div className="ustawienia-sesje-list">
            {sesje.map((s) => (
              <div key={s.Id} className="ustawienia-sesje-row">
                <span className="ustawienia-sesje-kropka" title="Aktywny/a" />
                <span className="ustawienia-sesje-nazwa">
                  {s.FullName} <span className="ustawienia-rola">({ROLE_LABELS[s.Role] || s.Role})</span>
                </span>
                <span className="ustawienia-sesje-czas">
                  aktywny/a {formatPrzedChwila(s.OstatniaAktywnosc)} · zalogowano {formatGodzinaLubData(s.ZalogowanyOd)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="panel">
        <h2>Konta użytkowników</h2>
        <p className="panel-hint">
          Gdy ktoś przestaje pracować, dezaktywuj jego konto. Historia zleceń i raporty zostają.
        </p>
        <div className="ustawienia-email-list">
          {konta.map(u => (
            <div key={u.Id} className="ustawienia-email-row">
              <span className="ustawienia-email-name">
                {u.FullName} <span className="ustawienia-rola">({ROLE_LABELS[u.Role] || u.Role})</span>
              </span>
              <span>{u.Aktywny ? 'Aktywne' : 'Nieaktywne'}</span>
              {u.Role !== 'superadmin' && (
                <button className="btn btn-secondary btn-small" onClick={() => handleZmienAktywnosc(u)}>
                  {u.Aktywny ? 'Dezaktywuj' : 'Przywróć'}
                </button>
              )}
            </div>
          ))}
        </div>
      </section>

      <section className="panel">
        <h2>Adresy e-mail użytkowników</h2>
        <p className="panel-hint">Potrzebne do wysyłki powiadomień o nowych i zakończonych zadaniach.</p>
        <div className="ustawienia-email-list">
          {users.map(u => (
            <div key={u.Id} className="ustawienia-email-row">
              <span className="ustawienia-email-name">{u.FullName}</span>
              <input
                type="email"
                placeholder="adres@email.pl"
                value={emailDrafts[u.Id] ?? ''}
                onChange={(e) => setEmailDrafts(d => ({ ...d, [u.Id]: e.target.value }))}
              />
              <button className="btn btn-secondary btn-small" onClick={() => handleZapiszEmail(u.Id)}>
                Zapisz
              </button>
            </div>
          ))}
        </div>
      </section>

      <section className="panel">
        <h2>Reset hasła użytkownika</h2>
        <p className="panel-hint">
          Ustaw nowe hasło dla wybranego konta (np. gdy ktoś zapomni swojego). Hasło musi mieć co
          najmniej 6 znaków. Nowe hasło zostaje od razu zahaszowane i nigdzie nie jest zapisywane
          jawnym tekstem — przekaż je danej osobie bezpośrednio (np. ustnie).
        </p>
        <div className="ustawienia-email-list">
          {users.map(u => (
            <div key={u.Id} className="ustawienia-email-row">
              <span className="ustawienia-email-name">
                {u.FullName} <span className="ustawienia-rola">({u.Role})</span>
              </span>
              <input
                type="text"
                placeholder="nowe hasło (min. 6 znaków)"
                value={hasloDrafts[u.Id] ?? ''}
                onChange={(e) => setHasloDrafts(d => ({ ...d, [u.Id]: e.target.value }))}
              />
              <button className="btn btn-secondary btn-small" onClick={() => handleZapiszHaslo(u.Id)}>
                Ustaw hasło
              </button>
            </div>
          ))}
        </div>
      </section>

      <section className="panel">
        <h2>Powiadomienia mailowe o zakończonych robotach</h2>
        <p className="panel-hint">
          Zaznacz, kto ma dostawać maila, gdy mechanik zakończy robotę. Jeśli nikogo nie zaznaczysz,
          mail dostaną domyślnie wszyscy z rolą szef/kierownik.
        </p>
        <div className="ustawienia-checkbox-list">
          {szefKierownik.map(u => (
            <label key={u.Id} className="checkbox-option">
              <input
                type="checkbox"
                checked={powiadomienia.includes(u.Id)}
                onChange={() => handleTogglePowiadomienie(u.Id)}
              />
              {u.FullName} <span className="ustawienia-rola">({u.Role})</span>
            </label>
          ))}
        </div>
      </section>

      <section className="panel">
        <h2>Dalsze kroki po zakończeniu roboty (Wyposażenie + Inspecto / Mycie)</h2>
        <p className="panel-hint">
          Gdy mechanik zakończy robotę, pojazd jest mechanicznie gotowy, ale zostaje jeszcze do zrobienia:
          Wyposażenie + Inspecto oraz Mycie. Przy każdym z tych zadań zaznacz osoby, które mogą je
          wykonywać — można zaznaczyć kilka. Zadanie dostaje zawsze tylko JEDNA z nich: ta, która ma
          najmniej pracy (niewykonane zadania po naprawie + przydzielone i rozpoczęte roboty; przy remisie — na zmianę). Osoby na urlopie (oznaczone na
          Tablicy mechaników) są pomijane; jeśli wszystkie zaznaczone osoby są na urlopie, zadanie trafi
          do mechanika, który zakończył daną robotę. Jeśli nie zaznaczysz nikogo, zadanie nie zostanie utworzone.
        </p>
        <div className="ustawienia-przypisania-list">
          {mechanicyIKierownicy.length === 0 && <p>Brak kont z rolą „mechanik” lub „kierownik” w systemie.</p>}
          {mechanicyIKierownicy.length > 0 && przypisania.map(p => {
            const przypisaneIds = (p.UserIds || (p.UserId ? [p.UserId] : [])).map(Number);
            return (
              <div key={p.Typ} className="ustawienia-typ-block">
                <span className="ustawienia-email-name">{p.TypLabel}</span>
                <div className="ustawienia-checkbox-list">
                  {mechanicyIKierownicy.map(u => (
                    <label key={u.Id} className="checkbox-option">
                      <input
                        type="checkbox"
                        checked={przypisaneIds.includes(Number(u.Id))}
                        onChange={() => handleZmienPrzypisanie(p.Typ, Number(u.Id))}
                      />
                      {u.FullName}{u.NaUrlopie ? ' (na urlopie)' : ''}
                    </label>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="panel">
        <h2>Godziny pracy mechaników</h2>
        <p className="panel-hint">
          Pasek upływu czasu na Tablicy mechaników liczy czas trwania roboty wg RZECZYWISTYCH godzin
          pracy danej osoby (a nie zegarowych 24h) — pomijając noce, przerwę obiadową i dni wolne.
          Przerwę możesz ustawić na 0 minut, jeśli danego dnia nie obowiązuje. Sobotę można całkiem
          wyłączyć, jeśli dana osoba w soboty nie pracuje.
        </p>
        <div className="ustawienia-godziny-list">
          {mechanicyIKierownicy.length === 0 && <p>Brak kont z rolą „mechanik” lub „kierownik” w systemie.</p>}
          {mechanicyIKierownicy.map(u => {
            const d = godzinyDrafts[u.Id];
            if (!d) return null;
            return (
              <div key={u.Id} className="ustawienia-godziny-card">
                <div className="ustawienia-godziny-nazwa">{u.FullName} <span className="ustawienia-rola">({u.Role})</span></div>

                <div className="ustawienia-godziny-blok">
                  <div className="ustawienia-godziny-blok-tytul">Poniedziałek–piątek</div>
                  <div className="ustawienia-godziny-rzad">
                    <label>Od <input type="time" value={d.godzTydzOd} onChange={e => handleZmienGodziny(u.Id, 'godzTydzOd', e.target.value)} /></label>
                    <label>Do <input type="time" value={d.godzTydzDo} onChange={e => handleZmienGodziny(u.Id, 'godzTydzDo', e.target.value)} /></label>
                  </div>
                  <div className="ustawienia-godziny-rzad">
                    <label>Przerwa od <input type="time" value={d.godzTydzPrzerwaOd || ''} disabled={Number(d.godzTydzPrzerwaMin) <= 0} onChange={e => handleZmienGodziny(u.Id, 'godzTydzPrzerwaOd', e.target.value)} /></label>
                    <label>Ile minut <input type="number" min="0" step="5" className="ustawienia-godziny-min" value={d.godzTydzPrzerwaMin} onChange={e => handleZmienGodziny(u.Id, 'godzTydzPrzerwaMin', e.target.value)} /></label>
                    <span className="ustawienia-godziny-podpowiedz">0 = brak przerwy w tygodniu</span>
                  </div>
                </div>

                <div className="ustawienia-godziny-blok">
                  <div className="ustawienia-godziny-blok-tytul">
                    <label className="checkbox-option checkbox-option--inline">
                      <input
                        type="checkbox"
                        checked={d.sobotaPracuje}
                        onChange={e => handleZmienGodziny(u.Id, 'sobotaPracuje', e.target.checked)}
                      />
                      Pracuje w soboty
                    </label>
                  </div>
                  {d.sobotaPracuje && (
                    <>
                      <div className="ustawienia-godziny-rzad">
                        <label>Od <input type="time" value={d.godzSobOd} onChange={e => handleZmienGodziny(u.Id, 'godzSobOd', e.target.value)} /></label>
                        <label>Do <input type="time" value={d.godzSobDo} onChange={e => handleZmienGodziny(u.Id, 'godzSobDo', e.target.value)} /></label>
                      </div>
                      <div className="ustawienia-godziny-rzad">
                        <label>Przerwa od <input type="time" value={d.godzSobPrzerwaOd || ''} disabled={Number(d.godzSobPrzerwaMin) <= 0} onChange={e => handleZmienGodziny(u.Id, 'godzSobPrzerwaOd', e.target.value)} /></label>
                        <label>Ile minut <input type="number" min="0" step="5" className="ustawienia-godziny-min" value={d.godzSobPrzerwaMin} onChange={e => handleZmienGodziny(u.Id, 'godzSobPrzerwaMin', e.target.value)} /></label>
                        <span className="ustawienia-godziny-podpowiedz">0 = brak przerwy w sobotę</span>
                      </div>
                    </>
                  )}
                </div>

                <button className="btn btn-secondary btn-small" onClick={() => handleZapiszGodziny(u.Id)}>
                  Zapisz godziny
                </button>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
