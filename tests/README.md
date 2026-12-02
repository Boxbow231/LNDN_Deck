# Tests des API Rules PocketBase — `LNDN_Deck`

Cette suite de tests (Node.js natif, **zéro dépendance npm**) reproduit l'ensemble des appels PocketBase effectués par le frontend (`web/js/**`) afin de vérifier immédiatement :

1. **`[FONCTIONNEL]`** — Quelles fonctionnalités légitimes sont cassées par une API Rule trop stricte (avec le nom exact de la règle, le fichier JS impacté et une piste d'allègement).
2. **`[SÉCURITÉ]`** — Quels accès illégitimes (anonyme, tiers non-participant, spectateur, non-modérateur) restent bien bloqués afin de ne pas rouvrir de faille en allégeant une règle.

Tous les comptes (`t..._alice`, `bob`, `charlie`, `diana`, `eve`) et enregistrements créés pendant le test sont automatiquement supprimés à la fin dans le hook `after()`.

---

## Prérequis

- Node.js 18+ (déjà installé sur la machine : `node -v`)
- Une instance PocketBase démarrée (locale `http://127.0.0.1:8090` ou de préprod/test)

---

## Lancer les tests (PowerShell)

### 1. Contre PocketBase en local (`http://127.0.0.1:8090`)

```powershell
node --test tests/api-rules.test.mjs
```

### 2. Sans déclencher d'e-mail via le hook `pb_hooks/email_bug.pb.js`

```powershell
$env:SKIP_BUG_CREATE="1"; node --test tests/api-rules.test.mjs
```

### 3. Contre une URL spécifique + nettoyage garanti via superuser

```powershell
$env:PB_URL="http://127.0.0.1:8090"
$env:PB_ADMIN_EMAIL="admin@exemple.com"
$env:PB_ADMIN_PASSWORD="votre_mot_de_passe_admin"
$env:SKIP_BUG_CREATE="1"
node --test tests/api-rules.test.mjs
```

### 4. Tester aussi la modération `Boxbow` sur `maledictions`

```powershell
$env:PB_BOXBOW_EMAIL="email_de_boxbow"
$env:PB_BOXBOW_PASSWORD="mdp_de_boxbow"
node --test tests/api-rules.test.mjs
```

### 5. Exécuter uniquement les tests fonctionnels (sans les garde-fous de sécurité)

```powershell
$env:ONLY_FUNCTIONAL="1"; node --test tests/api-rules.test.mjs
```

---

## Pièges fréquents identifiés dans le code frontend

Si certains tests échouent après durcissement des règles, voici les 4 cas les plus courants dans `LNDN_Deck` :

1. **`users.listRule` / `users.viewRule`** : si restreintes à `id = @request.auth.id`, la recherche d'amis (`amis/recherche.js`) et tous les `expand: 'demandeur,receveur,utilisateur'` cassent. Utiliser `@request.auth.id != ""` et mettre `emailVisibility: false` à l'inscription pour ne pas exposer les adresses e-mail.
2. **Parcours d'invitation (`accueil/invitations.js`)** : quand un ami reçoit une invitation, il n'est **pas encore** dans `participants`. Il doit pourtant pouvoir :
   - lire l'aventure via `expand: 'aventure'` (`aventures.viewRule`) ;
   - créer son `joueur` (`joueurs.createRule`) et son `deck` (`decks.createRule`) ;
   - s'ajouter dans `participants` avec `permission = 'deck'` (`participants.createRule`).
3. **Foire & Bannissement (`deck/foire.js`, `deck/cartes.js`)** : les participants `deck` et `admin` appellent `aventures.update(...)` pour modifier `foire` et `bannissement`. Si `aventures.updateRule` n'autorise que `createur = @request.auth.id`, ces deux fonctionnalités cassent pour tous les invités.
4. **Héros sans compte (`deck/slots.js:224`)** : lorsqu'un participant `deck` ou `admin` crée un héros sur un slot libre, le frontend envoie `utilisateur: createurAventureId` (et non l'ID du participant connecté).
