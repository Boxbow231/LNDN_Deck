/**
 * Suite de tests automatisés des API Rules PocketBase pour LNDN_Deck.
 *
 * Objectif :
 *  1. [FONCTIONNEL] Vérifier que toutes les fonctionnalités réelles du frontend (web/js/**)
 *     passent bien les API Rules PocketBase pour chaque rôle (Anonyme, Utilisateur, Créateur,
 *     Participant deck, Participant admin, Spectateur, Ami).
 *  2. [SÉCURITÉ] Vérifier que les accès illégitimes (Anonyme, Tiers non-participant, Spectateur,
 *     Non-modérateur) restent bloqués, afin de ne pas rouvrir de faille en allégeant une règle.
 *
 * Variables d'environnement optionnelles :
 *  - PB_URL              : URL de PocketBase (défaut : http://127.0.0.1:8090)
 *  - PB_ADMIN_EMAIL      : Email superuser PocketBase (optionnel, utile pour le nettoyage garanti)
 *  - PB_ADMIN_PASSWORD   : Mot de passe superuser PocketBase (optionnel)
 *  - PB_BOXBOW_EMAIL     : Email du compte modérateur Boxbow (optionnel, teste update/delete maledictions)
 *  - PB_BOXBOW_PASSWORD  : Mot de passe du compte modérateur Boxbow (optionnel)
 *  - SKIP_BUG_CREATE=1   : Ignore les tests de création dans `maledictions` (évite l'envoi d'e-mail via email_bug.pb.js)
 *  - ONLY_FUNCTIONAL=1   : N'exécute que les tests fonctionnels (ignore les tests de sécurité)
 *
 * Lancement :
 *  node --test tests/api-rules.test.mjs
 */

import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { PbClient, PocketBaseError } from './pb-client.mjs';

const PB_URL = process.env.PB_URL || 'http://127.0.0.1:8090';
const PB_ADMIN_EMAIL = process.env.PB_ADMIN_EMAIL || '';
const PB_ADMIN_PASSWORD = process.env.PB_ADMIN_PASSWORD || '';
const PB_BOXBOW_EMAIL = process.env.PB_BOXBOW_EMAIL || '';
const PB_BOXBOW_PASSWORD = process.env.PB_BOXBOW_PASSWORD || '';
const SKIP_BUG_CREATE = process.env.SKIP_BUG_CREATE === '1';
const ONLY_FUNCTIONAL = process.env.ONLY_FUNCTIONAL === '1';

const RUN_ID = `t${Date.now().toString(36)}`;
const TEST_PASSWORD = 'TestPassword123!';
const DECK_BASE_1 = ['D1B01', 'D1B02', 'D1B03', 'D1B04', 'D1B05'];
const DECK_BASE_2 = ['D2B01', 'D2B02', 'D2B03', 'D2B04', 'D2B05'];

// Clients par acteur
const anon = new PbClient(PB_URL);
const superuser = new PbClient(PB_URL);
const boxbow = new PbClient(PB_URL);

const actors = {
    alice: { client: new PbClient(PB_URL), record: null, email: `${RUN_ID}_alice@test.local`, username: `${RUN_ID}_alice` },
    bob: { client: new PbClient(PB_URL), record: null, email: `${RUN_ID}_bob@test.local`, username: `${RUN_ID}_bob` },
    charlie: { client: new PbClient(PB_URL), record: null, email: `${RUN_ID}_charlie@test.local`, username: `${RUN_ID}_charlie` },
    diana: { client: new PbClient(PB_URL), record: null, email: `${RUN_ID}_diana@test.local`, username: `${RUN_ID}_diana` }, // Tiers extérieur
    eve: { client: new PbClient(PB_URL), record: null, email: `${RUN_ID}_eve@test.local`, username: `${RUN_ID}_eve` },       // Compte dédié au test de suppression de compte
};

// État partagé entre les étapes fonctionnelles
const state = {
    hasSuperuser: false,
    hasBoxbow: false,
    amitieAliceBobId: null,
    aventureAliceId: null,
    joueurAliceId: null,
    deckAliceId: null,
    participantAliceId: null,
    invitationBobId: null,
    joueurBobId: null,
    deckBobId: null,
    participantBobId: null,
    joueurFantomeId: null,
    deckFantomeId: null,
    bugId: null,
};

// Registre de nettoyage pour laisser la base propre même en cas d'échec
const created = {
    decks: [],
    joueurs: [],
    participants: [],
    invitations_aventures: [],
    aventures: [],
    amis: [],
    maledictions: [],
    users: [],
};

function track(collection, id, preferredClient = null) {
    if (!id) return;
    created[collection].push({ id, client: preferredClient });
}

/**
 * Vérifie qu'une opération légitime réussit.
 * En cas d'échec, affiche précisément quelle API Rule est probablement trop stricte.
 */
async function expectAllowed(fn, { rule, feature, hint }) {
    try {
        return await fn();
    } catch (err) {
        if (err instanceof PocketBaseError) {
            assert.fail(
                `❌ FONCTIONNALITÉ CASSÉE : ${feature}\n` +
                `   Règle probable : ${rule}\n` +
                `   Réponse serveur : ${err.message}\n` +
                (err.data ? `   Détails validation : ${JSON.stringify(err.data)}\n` : '') +
                `   Piste d'allègement : ${hint}`
            );
        }
        throw err;
    }
}

/**
 * Vérifie qu'une opération non autorisée est bien refusée (HTTP 400/401/403/404)
 * ou renvoie une liste vide lorsque PocketBase filtre silencieusement les résultats.
 */
async function expectBlocked(fn, { rule, risk, checkEmptyList = false }) {
    try {
        const res = await fn();
        if (checkEmptyList && Array.isArray(res)) {
            assert.equal(
                res.length,
                0,
                `⚠️  FAILLE DE SÉCURITÉ : ${risk}\n` +
                `   Règle à vérifier : ${rule}\n` +
                `   Résultat : ${res.length} enregistrement(s) exposé(s) au lieu de 0.`
            );
            return;
        }
        assert.fail(
            `⚠️  FAILLE DE SÉCURITÉ : ${risk}\n` +
            `   Règle à vérifier : ${rule}\n` +
            `   L'opération a réussi alors qu'elle aurait dû être bloquée.`
        );
    } catch (err) {
        if (err instanceof PocketBaseError) {
            assert.ok(
                [400, 401, 403, 404].includes(err.status),
                `Statut inattendu (${err.status}) pour un refus attendu : ${err.message}`
            );
            return;
        }
        throw err;
    }
}

async function createAndAuthActor(key) {
    const actor = actors[key];
    const data = {
        username: actor.username,
        name: actor.username,
        email: actor.email,
        emailVisibility: false,
        password: TEST_PASSWORD,
        passwordConfirm: TEST_PASSWORD,
    };

    const rec = await expectAllowed(
        () => anon.collection('users').create(data),
        {
            rule: 'users.createRule',
            feature: `Inscription d'un nouveau joueur (${key}) — web/js/auth/register.js`,
            hint: 'users.createRule doit être "" (ouvert) pour permettre l\'inscription.',
        }
    );
    actor.record = rec;
    track('users', rec.id, actor.client);

    // Si authRule exige verified = true et que le superuser est fourni, on vérifie le compte de test
    if (state.hasSuperuser) {
        try {
            await superuser.collection('users').update(rec.id, { verified: true });
        } catch {
            // Ignoré si le champ n'est pas modifiable
        }
    }

    await expectAllowed(
        () => actor.client.authWithPassword('users', actor.email, TEST_PASSWORD),
        {
            rule: 'users.authRule',
            feature: `Connexion par email/mot de passe (${key}) — web/js/auth/login.js`,
            hint: 'Si users.authRule exige verified = true, fournissez PB_ADMIN_EMAIL/PB_ADMIN_PASSWORD pour valider les comptes de test, ou vérifiez authRule.',
        }
    );
}

// ============================================================================
// INITIALISATION ET NETTOYAGE GLOBAL
// ============================================================================

before(async () => {
    await anon.health();

    if (PB_ADMIN_EMAIL && PB_ADMIN_PASSWORD) {
        await superuser.authSuperuser(PB_ADMIN_EMAIL, PB_ADMIN_PASSWORD);
        state.hasSuperuser = true;
    }

    if (PB_BOXBOW_EMAIL && PB_BOXBOW_PASSWORD) {
        await boxbow.authWithPassword('users', PB_BOXBOW_EMAIL, PB_BOXBOW_PASSWORD);
        state.hasBoxbow = true;
    }

    for (const key of ['alice', 'bob', 'charlie', 'diana', 'eve']) {
        await createAndAuthActor(key);
    }
});

after(async () => {
    const order = [
        'decks',
        'joueurs',
        'participants',
        'invitations_aventures',
        'aventures',
        'amis',
        'maledictions',
        'users',
    ];

    for (const col of order) {
        for (const item of [...created[col]].reverse()) {
            const clientsToTry = [];
            if (state.hasSuperuser) clientsToTry.push(superuser);
            if (item.client) clientsToTry.push(item.client);
            clientsToTry.push(actors.alice.client, actors.bob.client, actors.charlie.client);

            for (const c of clientsToTry) {
                if (!c.token) continue;
                try {
                    await c.collection(col).delete(item.id);
                    break;
                } catch {
                    // On tente le client suivant (ex: déjà supprimé ou règle restrictive)
                }
            }
        }
    }
});

// ============================================================================
// 1. COLLECTION `users` (Authentification, Recherche d'amis, Profil)
// ============================================================================

describe('[FONCTIONNEL] Collection `users`', () => {
    test('users.listRule — Recherche d\'amis par un utilisateur connecté (amis/recherche.js)', async () => {
        const list = await expectAllowed(
            () => actors.alice.client.collection('users').getFullList(),
            {
                rule: 'users.listRule',
                feature: 'Recherche de joueurs sur la page Amis (web/js/amis/recherche.js:10)',
                hint: 'Autoriser au minimum `@request.auth.id != ""` sur users.listRule (et passer emailVisibility à false à l\'inscription pour protéger les emails).',
            }
        );
        const foundBob = list.some((u) => u.id === actors.bob.record.id);
        assert.ok(
            foundBob,
            '❌ FONCTIONNALITÉ CASSÉE : users.listRule filtre trop fortement (Alice ne voit pas Bob dans la liste).\n' +
            '   Impact : La recherche d\'amis (amis/recherche.js) et la vérification de pseudo (accueil/compte.js) ne trouvent aucun autre joueur.\n' +
            '   Piste d\'allègement : Mettre `@request.auth.id != ""` sur users.listRule (au lieu de `id = @request.auth.id`).'
        );
    });

    test('users.listRule — Vérification d\'unicité du pseudo (accueil/compte.js)', async () => {
        const found = await expectAllowed(
            () =>
                actors.alice.client
                    .collection('users')
                    .getFirstListItem(`name = "${actors.bob.username}" && id != "${actors.alice.record.id}"`),
            {
                rule: 'users.listRule',
                feature: 'Vérification de disponibilité du pseudo (web/js/accueil/compte.js:41)',
                hint: 'users.listRule doit permettre aux utilisateurs connectés de rechercher les autres pseudos (`@request.auth.id != ""`).',
            }
        );
        assert.equal(found.id, actors.bob.record.id);
    });

    test('users.viewRule — Lecture d\'un autre utilisateur pour les `expand` (amis, invitations, participants)', async () => {
        const bobView = await expectAllowed(
            () => actors.alice.client.collection('users').getOne(actors.bob.record.id),
            {
                rule: 'users.viewRule',
                feature: 'Affichage du pseudo des amis / demandeurs / participants via expand',
                hint: 'users.viewRule doit être au minimum `@request.auth.id != ""` (sinon tous les `expand: "demandeur,receveur,utilisateur"` renvoient vide !).',
            }
        );
        assert.equal(bobView.id, actors.bob.record.id);
    });

    test('users.updateRule — Modification de son propre profil (accueil/compte.js)', async () => {
        const updated = await expectAllowed(
            () =>
                actors.alice.client.collection('users').update(actors.alice.record.id, {
                    name: `${actors.alice.username}_v2`,
                }),
            {
                rule: 'users.updateRule',
                feature: 'Mise à jour du profil utilisateur (web/js/accueil/compte.js:45)',
                hint: 'users.updateRule doit autoriser `id = @request.auth.id`.',
            }
        );
        assert.equal(updated.name, `${actors.alice.username}_v2`);
    });
});

// ============================================================================
// 2. COLLECTION `cartes_butins` (Catalogue)
// ============================================================================

describe('[FONCTIONNEL] Collection `cartes_butins`', () => {
    test('cartes_butins.listRule — Chargement du catalogue des cartes (deck/main.js)', async () => {
        const cartes = await expectAllowed(
            () => actors.alice.client.collection('cartes_butins').getFullList({ sort: 'cote' }),
            {
                rule: 'cartes_butins.listRule',
                feature: 'Chargement du catalogue des cartes dans deck.html (web/js/deck/main.js:132)',
                hint: 'cartes_butins.listRule doit être `@request.auth.id != ""` (ou "" si public).',
            }
        );
        assert.ok(Array.isArray(cartes));
    });
});

// ============================================================================
// 3. COLLECTION `amis` (Demande, Acceptation, Liste, Refus, Retrait)
// ============================================================================

describe('[FONCTIONNEL] Collection `amis`', () => {
    test('amis.createRule — Alice envoie une demande d\'ami à Bob (amis/recherche.js)', async () => {
        const rel = await expectAllowed(
            () =>
                actors.alice.client.collection('amis').create({
                    demandeur: actors.alice.record.id,
                    receveur: actors.bob.record.id,
                    statut: 'attente',
                }),
            {
                rule: 'amis.createRule',
                feature: 'Envoi d\'une demande d\'ami (web/js/amis/recherche.js:68)',
                hint: 'amis.createRule doit autoriser `@request.auth.id != "" && @request.body.demandeur = @request.auth.id`.',
            }
        );
        state.amitieAliceBobId = rel.id;
        track('amis', rel.id, actors.alice.client);
    });

    test('amis.listRule + expand — Bob charge ses demandes en attente (amis/demandes.js)', async () => {
        const rels = await expectAllowed(
            () => actors.bob.client.collection('amis').getFullList({ expand: 'demandeur' }),
            {
                rule: 'amis.listRule',
                feature: 'Chargement des demandes d\'amis reçues (web/js/amis/demandes.js:4)',
                hint: 'amis.listRule doit autoriser `demandeur = @request.auth.id || receveur = @request.auth.id`.',
            }
        );
        const demande = rels.find((r) => r.id === state.amitieAliceBobId);
        assert.ok(demande, 'Bob ne voit pas la demande d\'ami envoyée par Alice (vérifier amis.listRule).');
        assert.ok(
            demande.expand?.demandeur?.id === actors.alice.record.id,
            '❌ expand.demandeur est vide ! Vérifiez users.viewRule (doit autoriser `@request.auth.id != ""`).'
        );
    });

    test('amis.updateRule — Bob accepte la demande d\'ami d\'Alice (amis/demandes.js)', async () => {
        const updated = await expectAllowed(
            () => actors.bob.client.collection('amis').update(state.amitieAliceBobId, { statut: 'accepte' }),
            {
                rule: 'amis.updateRule',
                feature: 'Acceptation d\'une demande d\'ami (web/js/amis/demandes.js:43)',
                hint: 'amis.updateRule doit autoriser le receveur : `receveur = @request.auth.id`.',
            }
        );
        assert.equal(updated.statut, 'accepte');
    });

    test('amis.listRule + expand — Alice et Bob voient l\'amitié acceptée (amis/liste.js & deck/invitations.js)', async () => {
        const aliceAmis = await expectAllowed(
            () =>
                actors.alice.client.collection('amis').getFullList({
                    filter: `(demandeur = "${actors.alice.record.id}" || receveur = "${actors.alice.record.id}") && statut = "accepte"`,
                    expand: 'demandeur,receveur',
                }),
            {
                rule: 'amis.listRule',
                feature: 'Liste des amis et modale d\'invitation (web/js/amis/liste.js:4, web/js/deck/invitations.js:25)',
                hint: 'amis.listRule doit autoriser `demandeur = @request.auth.id || receveur = @request.auth.id`.',
            }
        );
        const rel = aliceAmis.find((r) => r.id === state.amitieAliceBobId);
        assert.ok(rel, 'Alice ne voit pas son amitié acceptée avec Bob.');
        assert.ok(rel.expand?.receveur?.id === actors.bob.record.id, 'expand.receveur manquant (vérifier users.viewRule).');
    });

    test('amis.deleteRule — Refus d\'une demande par le receveur et retrait par le demandeur (amis/demandes.js & amis/liste.js)', async () => {
        // Charlie demande à Bob -> Bob refuse
        const rel1 = await actors.charlie.client.collection('amis').create({
            demandeur: actors.charlie.record.id,
            receveur: actors.bob.record.id,
            statut: 'attente',
        });
        track('amis', rel1.id, actors.charlie.client);

        await expectAllowed(
            () => actors.bob.client.collection('amis').delete(rel1.id),
            {
                rule: 'amis.deleteRule',
                feature: 'Refus d\'une demande d\'ami par le receveur (web/js/amis/demandes.js:59)',
                hint: 'amis.deleteRule doit autoriser `demandeur = @request.auth.id || receveur = @request.auth.id`.',
            }
        );

        // Alice demande à Charlie -> Alice retire la relation
        const rel2 = await actors.alice.client.collection('amis').create({
            demandeur: actors.alice.record.id,
            receveur: actors.charlie.record.id,
            statut: 'attente',
        });
        track('amis', rel2.id, actors.alice.client);

        await expectAllowed(
            () => actors.alice.client.collection('amis').delete(rel2.id),
            {
                rule: 'amis.deleteRule',
                feature: 'Retrait d\'un ami par le demandeur (web/js/amis/liste.js:48)',
                hint: 'amis.deleteRule doit autoriser `demandeur = @request.auth.id || receveur = @request.auth.id`.',
            }
        );
    });
});

// ============================================================================
// 4. CRÉATION D'AVENTURE PAR LE CRÉATEUR (`aventures`, `joueurs`, `decks`, `participants`)
// ============================================================================

describe('[FONCTIONNEL] Création et gestion d\'aventure par le Créateur (Alice)', () => {
    test('aventures.createRule + joueurs.createRule + decks.createRule — Création complète d\'aventure (accueil/aventures.js)', async () => {
        const av = await expectAllowed(
            () =>
                actors.alice.client.collection('aventures').create({
                    titre: `Aventure ${RUN_ID}`,
                    createur: actors.alice.record.id,
                }),
            {
                rule: 'aventures.createRule',
                feature: 'Création d\'une aventure (web/js/accueil/aventures.js:178)',
                hint: 'aventures.createRule doit autoriser `@request.auth.id != "" && @request.body.createur = @request.auth.id`.',
            }
        );
        state.aventureAliceId = av.id;
        track('aventures', av.id, actors.alice.client);

        const joueur = await expectAllowed(
            () =>
                actors.alice.client.collection('joueurs').create({
                    aventure: av.id,
                    utilisateur: actors.alice.record.id,
                    nom_provisoire: actors.alice.username,
                    emplacement: 1,
                }),
            {
                rule: 'joueurs.createRule',
                feature: 'Création du héros principal du créateur (web/js/accueil/aventures.js:179)',
                hint: 'joueurs.createRule doit autoriser le créateur de l\'aventure (`aventure.createur = @request.auth.id`).',
            }
        );
        state.joueurAliceId = joueur.id;
        track('joueurs', joueur.id, actors.alice.client);

        const deck = await expectAllowed(
            () =>
                actors.alice.client.collection('decks').create({
                    joueur: joueur.id,
                    cartes: DECK_BASE_1,
                }),
            {
                rule: 'decks.createRule',
                feature: 'Création du deck de base du créateur (web/js/accueil/aventures.js:180)',
                hint: 'decks.createRule doit autoriser le propriétaire du joueur ou le créateur de l\'aventure.',
            }
        );
        state.deckAliceId = deck.id;
        track('decks', deck.id, actors.alice.client);
    });

    test('aventures.listRule & viewRule & updateRule — Liste, ouverture, renommage, foire, bannissement par le Créateur', async () => {
        const list = await expectAllowed(
            () => actors.alice.client.collection('aventures').getFullList({ filter: `createur = "${actors.alice.record.id}"` }),
            {
                rule: 'aventures.listRule',
                feature: 'Affichage des aventures du créateur (web/js/accueil/aventures.js:11)',
                hint: 'aventures.listRule doit autoriser `createur = @request.auth.id`.',
            }
        );
        assert.ok(list.some((a) => a.id === state.aventureAliceId));

        await expectAllowed(
            () => actors.alice.client.collection('aventures').getOne(state.aventureAliceId),
            {
                rule: 'aventures.viewRule',
                feature: 'Ouverture de deck.html par le créateur (web/js/deck/main.js:107)',
                hint: 'aventures.viewRule doit autoriser `createur = @request.auth.id`.',
            }
        );

        await expectAllowed(
            () =>
                actors.alice.client.collection('aventures').update(state.aventureAliceId, {
                    titre: `Aventure ${RUN_ID} v2`,
                    foire: ['F01', null, null],
                    bannissement: ['D1B01'],
                }),
            {
                rule: 'aventures.updateRule',
                feature: 'Renommage / Foire / Bannissement par le créateur (accueil/aventures.js:129, deck/foire.js:92, deck/cartes.js:305)',
                hint: 'aventures.updateRule doit autoriser `createur = @request.auth.id`.',
            }
        );
    });

    test('participants.createRule & listRule — Auto-inscription du créateur en `admin` à l\'ouverture de deck.html (deck/main.js)', async () => {
        const part = await expectAllowed(
            () =>
                actors.alice.client.collection('participants').create({
                    aventures: state.aventureAliceId,
                    utilisateur: actors.alice.record.id,
                    permission: 'admin',
                }),
            {
                rule: 'participants.createRule',
                feature: 'Initialisation du participant créateur dans deck.html (web/js/deck/main.js:123)',
                hint: 'participants.createRule doit autoriser le créateur de l\'aventure (`aventures.createur = @request.auth.id`).',
            }
        );
        state.participantAliceId = part.id;
        track('participants', part.id, actors.alice.client);

        const parts = await expectAllowed(
            () =>
                actors.alice.client.collection('participants').getFullList({
                    filter: `aventures = "${state.aventureAliceId}"`,
                    expand: 'utilisateur',
                }),
            {
                rule: 'participants.listRule',
                feature: 'Chargement des participants dans deck.html (web/js/deck/participants.js:42)',
                hint: 'participants.listRule doit autoriser le créateur et les participants de l\'aventure.',
            }
        );
        assert.ok(parts.some((p) => p.id === part.id));
    });
});

// ============================================================================
// 5. PARCOURS COMPLET D'INVITATION (`invitations_aventures` -> `joueurs` -> `decks` -> `participants`)
// ============================================================================

describe('[FONCTIONNEL] Invitations d\'aventure et acceptation par un ami (Bob)', () => {
    test('invitations_aventures.createRule & listRule — Alice invite Bob sur l\'emplacement 2 (deck/invitations.js)', async () => {
        const inv = await expectAllowed(
            () =>
                actors.alice.client.collection('invitations_aventures').create({
                    aventure: state.aventureAliceId,
                    demandeur: actors.alice.record.id,
                    receveur: actors.bob.record.id,
                    emplacement: 2,
                }),
            {
                rule: 'invitations_aventures.createRule',
                feature: 'Envoi d\'une invitation d\'aventure (web/js/deck/invitations.js:86)',
                hint: 'invitations_aventures.createRule doit autoriser le créateur (et les admins) de l\'aventure.',
            }
        );
        state.invitationBobId = inv.id;
        track('invitations_aventures', inv.id, actors.alice.client);

        const listAlice = await expectAllowed(
            () =>
                actors.alice.client.collection('invitations_aventures').getFullList({
                    filter: `aventure = "${state.aventureAliceId}"`,
                    expand: 'receveur',
                }),
            {
                rule: 'invitations_aventures.listRule',
                feature: 'Affichage des emplacements réservés dans deck.html (web/js/deck/slots.js:4)',
                hint: 'invitations_aventures.listRule doit autoriser le créateur et les membres de l\'aventure.',
            }
        );
        assert.ok(listAlice.some((i) => i.id === inv.id));
    });

    test('invitations_aventures.listRule + expand(aventure,demandeur) — Bob voit son invitation sur accueil.html (accueil/invitations.js)', async () => {
        const listBob = await expectAllowed(
            () =>
                actors.bob.client.collection('invitations_aventures').getFullList({
                    filter: `receveur = "${actors.bob.record.id}"`,
                    expand: 'aventure,demandeur',
                }),
            {
                rule: 'invitations_aventures.listRule',
                feature: 'Affichage des invitations reçues sur accueil.html (web/js/accueil/invitations.js:4)',
                hint: 'invitations_aventures.listRule doit autoriser `receveur = @request.auth.id`.',
            }
        );
        const inv = listBob.find((i) => i.id === state.invitationBobId);
        assert.ok(inv, 'Bob ne voit pas son invitation d\'aventure (vérifier invitations_aventures.listRule).');

        // POINT CRITIQUE : accueil/invitations.js:12 fait `if (!av || !demandeur) return;` !
        assert.ok(
            inv.expand?.aventure?.id === state.aventureAliceId,
            '❌ FONCTIONNALITÉ CASSÉE : `inv.expand.aventure` est vide pour Bob !\n' +
            '   Impact : Dans web/js/accueil/invitations.js:12 (`if (!av || !demandeur) return;`), l\'invitation est INVISIBLE pour Bob !\n' +
            '   Règle probable : aventures.viewRule (trop stricte : Bob n\'est pas encore participant quand il reçoit l\'invitation).\n' +
            '   Piste d\'allègement : Autoriser aussi dans aventures.viewRule les utilisateurs ayant une invitation en cours (`@collection.invitations_aventures.aventure ?= id && @collection.invitations_aventures.receveur ?= @request.auth.id`).'
        );
        assert.ok(
            inv.expand?.demandeur?.id === actors.alice.record.id,
            '❌ FONCTIONNALITÉ CASSÉE : `inv.expand.demandeur` est vide pour Bob !\n' +
            '   Règle probable : users.viewRule.'
        );
    });

    test('Acceptation d\'invitation par Bob : getOne -> create joueur -> create deck -> create participant -> delete invitation (accueil/invitations.js)', async () => {
        // 1. getOne sur l'invitation
        const inv = await expectAllowed(
            () => actors.bob.client.collection('invitations_aventures').getOne(state.invitationBobId),
            {
                rule: 'invitations_aventures.viewRule',
                feature: 'Lecture de l\'invitation lors du clic "Rejoindre" (web/js/accueil/invitations.js:39)',
                hint: 'invitations_aventures.viewRule doit autoriser `receveur = @request.auth.id`.',
            }
        );
        assert.equal(inv.emplacement, 2);

        // 2. Bob crée son joueur AVANT d'être dans `participants` !
        const joueurBob = await expectAllowed(
            () =>
                actors.bob.client.collection('joueurs').create({
                    aventure: state.aventureAliceId,
                    utilisateur: actors.bob.record.id,
                    nom_provisoire: actors.bob.username,
                    emplacement: inv.emplacement,
                }),
            {
                rule: 'joueurs.createRule',
                feature: 'Création du héros de Bob en acceptant l\'invitation (web/js/accueil/invitations.js:42)',
                hint: 'ATTENTION : Bob n\'est PAS ENCORE dans `participants` à cette étape ! joueurs.createRule doit autoriser un utilisateur ayant une invitation active pour cette aventure (`@collection.invitations_aventures.aventure ?= @request.body.aventure && @collection.invitations_aventures.receveur ?= @request.auth.id`).',
            }
        );
        state.joueurBobId = joueurBob.id;
        track('joueurs', joueurBob.id, actors.bob.client);

        // 3. Bob crée son deck
        const deckBob = await expectAllowed(
            () =>
                actors.bob.client.collection('decks').create({
                    joueur: joueurBob.id,
                    cartes: DECK_BASE_2,
                }),
            {
                rule: 'decks.createRule',
                feature: 'Création du deck de Bob en acceptant l\'invitation (web/js/accueil/invitations.js:43)',
                hint: 'decks.createRule doit autoriser le propriétaire du joueur (`@request.body.joueur.utilisateur = @request.auth.id`).',
            }
        );
        state.deckBobId = deckBob.id;
        track('decks', deckBob.id, actors.bob.client);

        // 4. Bob crée sa ligne `participants` (permission: 'deck')
        const partBob = await expectAllowed(
            () =>
                actors.bob.client.collection('participants').create({
                    aventures: state.aventureAliceId,
                    utilisateur: actors.bob.record.id,
                    permission: 'deck',
                }),
            {
                rule: 'participants.createRule',
                feature: 'Inscription de Bob dans `participants` en acceptant l\'invitation (web/js/accueil/invitations.js:45)',
                hint: 'participants.createRule doit autoriser un utilisateur invité à s\'ajouter en `permission = "deck"` (`@request.body.utilisateur = @request.auth.id && @request.body.permission = "deck" && @collection.invitations_aventures.aventure ?= @request.body.aventures && @collection.invitations_aventures.receveur ?= @request.auth.id`).',
            }
        );
        state.participantBobId = partBob.id;
        track('participants', partBob.id, actors.bob.client);

        // 5. Bob supprime l'invitation consommée
        await expectAllowed(
            () => actors.bob.client.collection('invitations_aventures').delete(state.invitationBobId),
            {
                rule: 'invitations_aventures.deleteRule',
                feature: 'Suppression de l\'invitation après acceptation (web/js/accueil/invitations.js:46)',
                hint: 'invitations_aventures.deleteRule doit autoriser `receveur = @request.auth.id || demandeur = @request.auth.id || aventure.createur = @request.auth.id`.',
            }
        );
    });

    test('invitations_aventures.deleteRule — Refus par le receveur et annulation par le créateur', async () => {
        // Refus par Charlie
        const inv1 = await actors.alice.client.collection('invitations_aventures').create({
            aventure: state.aventureAliceId,
            demandeur: actors.alice.record.id,
            receveur: actors.charlie.record.id,
            emplacement: 3,
        });
        track('invitations_aventures', inv1.id, actors.alice.client);

        await expectAllowed(
            () => actors.charlie.client.collection('invitations_aventures').delete(inv1.id),
            {
                rule: 'invitations_aventures.deleteRule',
                feature: 'Refus d\'une invitation d\'aventure (web/js/accueil/invitations.js:59)',
                hint: 'invitations_aventures.deleteRule doit autoriser `receveur = @request.auth.id`.',
            }
        );

        // Annulation par Alice
        const inv2 = await actors.alice.client.collection('invitations_aventures').create({
            aventure: state.aventureAliceId,
            demandeur: actors.alice.record.id,
            receveur: actors.charlie.record.id,
            emplacement: 3,
        });
        track('invitations_aventures', inv2.id, actors.alice.client);

        await expectAllowed(
            () => actors.alice.client.collection('invitations_aventures').delete(inv2.id),
            {
                rule: 'invitations_aventures.deleteRule',
                feature: 'Annulation d\'une invitation depuis deck.html (web/js/deck/invitations.js:95)',
                hint: 'invitations_aventures.deleteRule doit autoriser le demandeur / créateur / admin.',
            }
        );
    });
});

// ============================================================================
// 6. INTERACTIONS D'UN PARTICIPANT `deck` (Bob) DANS `accueil.html` ET `deck.html`
// ============================================================================

describe('[FONCTIONNEL] Participant avec rôle `deck` (Bob)', () => {
    test('joueurs.listRule + expand(aventure) — Bob voit l\'aventure d\'Alice sur accueil.html (accueil/aventures.js)', async () => {
        const parts = await expectAllowed(
            () =>
                actors.bob.client.collection('joueurs').getFullList({
                    filter: `utilisateur = "${actors.bob.record.id}"`,
                    expand: 'aventure',
                }),
            {
                rule: 'joueurs.listRule + aventures.viewRule',
                feature: 'Affichage des aventures invitées sur accueil.html (web/js/accueil/aventures.js:12)',
                hint: 'joueurs.listRule doit autoriser le joueur, et aventures.viewRule doit autoriser les participants.',
            }
        );
        const monJoueur = parts.find((j) => j.id === state.joueurBobId);
        assert.ok(monJoueur, 'Bob ne retrouve pas son propre joueur.');
        assert.ok(
            monJoueur.expand?.aventure?.id === state.aventureAliceId,
            '❌ `expand.aventure` est vide pour Bob sur accueil.html ! Vérifiez aventures.viewRule pour les participants.'
        );
    });

    test('aventures.viewRule + participants.listRule + joueurs.listRule + decks.listRule — Ouverture de deck.html par Bob', async () => {
        await expectAllowed(
            () => actors.bob.client.collection('aventures').getOne(state.aventureAliceId),
            {
                rule: 'aventures.viewRule',
                feature: 'Ouverture de deck.html par un participant (web/js/deck/main.js:107)',
                hint: 'aventures.viewRule doit autoriser les membres présents dans `participants`.',
            }
        );

        const parts = await expectAllowed(
            () =>
                actors.bob.client.collection('participants').getFullList({
                    filter: `aventures = "${state.aventureAliceId}"`,
                    expand: 'utilisateur',
                }),
            {
                rule: 'participants.listRule',
                feature: 'Vérification des droits dans deck.html (web/js/deck/main.js:127 & participants.js:42)',
                hint: 'participants.listRule doit autoriser les participants de la même aventure.',
            }
        );
        assert.ok(parts.some((p) => p.id === state.participantBobId));

        const joueurs = await expectAllowed(
            () => actors.bob.client.collection('joueurs').getFullList({ filter: `aventure = "${state.aventureAliceId}"` }),
            {
                rule: 'joueurs.listRule',
                feature: 'Affichage de tous les héros de la table dans deck.html (web/js/deck/slots.js:3)',
                hint: 'joueurs.listRule doit autoriser les participants de l\'aventure à voir TOUS les héros de cette aventure (pas seulement le leur).',
            }
        );
        assert.ok(
            joueurs.some((j) => j.id === state.joueurAliceId),
            'Bob ne voit pas le héros d\'Alice sur la table ! Vérifiez joueurs.listRule.'
        );

        const decks = await expectAllowed(
            () =>
                actors.bob.client.collection('decks').getFullList({
                    filter: `joueur = "${state.joueurAliceId}" || joueur = "${state.joueurBobId}"`,
                }),
            {
                rule: 'decks.listRule',
                feature: 'Comptage des cartes utilisées sur toute la table (web/js/deck/cartes.js:483)',
                hint: 'decks.listRule doit autoriser les participants de l\'aventure à lire TOUS les decks de cette aventure.',
            }
        );
        assert.ok(
            decks.some((d) => d.id === state.deckAliceId) && decks.some((d) => d.id === state.deckBobId),
            'Bob ne peut pas lire tous les decks de la table (nécessaire pour le compteur d\'exemplaires).'
        );
    });

    test('decks.updateRule — Bob modifie son propre deck (deck/cartes.js)', async () => {
        const updated = await expectAllowed(
            () => actors.bob.client.collection('decks').update(state.deckBobId, { cartes: [...DECK_BASE_2, 'C01'] }),
            {
                rule: 'decks.updateRule',
                feature: 'Modification de son propre deck par un participant `deck` (web/js/deck/cartes.js:468)',
                hint: 'decks.updateRule doit autoriser le propriétaire (`joueur.utilisateur = @request.auth.id`) ou tout participant non-spectateur de l\'aventure.',
            }
        );
        assert.ok(updated.cartes.includes('C01'));
    });

    test('decks.updateRule — Bob (rôle `deck`) modifie le deck d\'un autre héros de la même aventure (deck/cartes.js)', async () => {
        const updated = await expectAllowed(
            () => actors.bob.client.collection('decks').update(state.deckAliceId, { cartes: [...DECK_BASE_1, 'C02'] }),
            {
                rule: 'decks.updateRule',
                feature: 'Modification du deck d\'un compagnon / héros sans compte par un rôle `deck` (web/js/deck/cartes.js:75,468)',
                hint: 'Dans deck/cartes.js, le rôle `deck` a le droit de modifier tous les decks de la table (notamment les héros sans compte appartenant au créateur). decks.updateRule doit autoriser les participants avec permission != "spectateur".',
            }
        );
        assert.ok(updated.cartes.includes('C02'));
    });

    test('joueurs.updateRule — Bob renomme son propre héros (deck/slots.js)', async () => {
        const updated = await expectAllowed(
            () => actors.bob.client.collection('joueurs').update(state.joueurBobId, { nom_provisoire: 'Bob le Brave' }),
            {
                rule: 'joueurs.updateRule',
                feature: 'Renommage de son propre héros par un rôle `deck` (web/js/deck/slots.js:64,244)',
                hint: 'joueurs.updateRule doit autoriser `utilisateur = @request.auth.id` (tant que le joueur est dans l\'aventure et non spectateur).',
            }
        );
        assert.equal(updated.nom_provisoire, 'Bob le Brave');
    });

    test('aventures.updateRule — Bob (rôle `deck`) modifie la Foire et le Bannissement (deck/foire.js & deck/cartes.js)', async () => {
        await expectAllowed(
            () =>
                actors.bob.client.collection('aventures').update(state.aventureAliceId, {
                    foire: ['F01', 'F02', null],
                    bannissement: ['D1B01', 'D2B01'],
                }),
            {
                rule: 'aventures.updateRule',
                feature: 'Modification de la Foire et du Bannissement par un participant `deck` (web/js/deck/foire.js:92, web/js/deck/cartes.js:305)',
                hint: 'SI aventures.updateRule est limitée à `createur = @request.auth.id`, alors la Foire et le Bannissement sont CASSÉS pour les invités (`deck` et `admin`) ! Il faut autoriser les participants de l\'aventure avec permission != "spectateur".',
            }
        );
    });

    test('joueurs.createRule + decks.createRule — Bob (rôle `deck`) crée un héros sans compte sur un slot libre (deck/slots.js:224)', async () => {
        // NOTE : Dans deck/slots.js:224, utilisateur est défini à `createurAventureId` (Alice), pas à Bob !
        const fantome = await expectAllowed(
            () =>
                actors.bob.client.collection('joueurs').create({
                    aventure: state.aventureAliceId,
                    utilisateur: actors.alice.record.id,
                    nom_provisoire: 'Héros Sans Compte',
                    emplacement: 3,
                }),
            {
                rule: 'joueurs.createRule',
                feature: 'Création d\'un héros sans compte sur un emplacement libre par un participant `deck` (web/js/deck/slots.js:183,224)',
                hint: 'ATTENTION : `slots.js:224` envoie `utilisateur: createurAventureId` (et non `@request.auth.id`) ! joueurs.createRule doit autoriser les participants `deck`/`admin` de l\'aventure même quand `@request.body.utilisateur = aventure.createur`.',
            }
        );
        state.joueurFantomeId = fantome.id;
        track('joueurs', fantome.id, actors.alice.client);

        const deckFantome = await expectAllowed(
            () =>
                actors.bob.client.collection('decks').create({
                    joueur: fantome.id,
                    cartes: DECK_BASE_1,
                }),
            {
                rule: 'decks.createRule',
                feature: 'Création du deck d\'un héros sans compte par un participant `deck` (web/js/deck/slots.js:225)',
                hint: 'decks.createRule doit autoriser les participants non-spectateurs de l\'aventure du joueur (pas seulement `joueur.utilisateur = @request.auth.id`).',
            }
        );
        state.deckFantomeId = deckFantome.id;
        track('decks', deckFantome.id, actors.alice.client);
    });
});

// ============================================================================
// 7. GESTION DES RÔLES & PARTICIPANT `admin` (Bob promu `admin`)
// ============================================================================

describe('[FONCTIONNEL] Gestion des droits et actions d\'un participant `admin`', () => {
    test('participants.updateRule — Alice promeut Bob en `admin` (deck/participants.js)', async () => {
        const updated = await expectAllowed(
            () => actors.alice.client.collection('participants').update(state.participantBobId, { permission: 'admin' }),
            {
                rule: 'participants.updateRule',
                feature: 'Changement de permission d\'un participant par le créateur (web/js/deck/participants.js:53)',
                hint: 'participants.updateRule doit autoriser `aventures.createur = @request.auth.id`.',
            }
        );
        assert.equal(updated.permission, 'admin');
    });

    test('joueurs.updateRule — Bob (`admin`) renomme un autre héros (deck/slots.js)', async () => {
        await expectAllowed(
            () => actors.bob.client.collection('joueurs').update(state.joueurFantomeId, { nom_provisoire: 'Héros Renommé Admin' }),
            {
                rule: 'joueurs.updateRule',
                feature: 'Renommage d\'un autre héros par un participant `admin` (web/js/deck/slots.js:53,244)',
                hint: 'joueurs.updateRule doit autoriser les participants ayant `permission = "admin"` dans l\'aventure.',
            }
        );
    });

    test('invitations_aventures.createRule & deleteRule — Bob (`admin`) invite Charlie et annule l\'invitation (deck/invitations.js)', async () => {
        const inv = await expectAllowed(
            () =>
                actors.bob.client.collection('invitations_aventures').create({
                    aventure: state.aventureAliceId,
                    demandeur: actors.bob.record.id,
                    receveur: actors.charlie.record.id,
                    emplacement: 4,
                }),
            {
                rule: 'invitations_aventures.createRule',
                feature: 'Invitation d\'un ami par un participant `admin` (web/js/deck/slots.js:202, deck/invitations.js:86)',
                hint: 'invitations_aventures.createRule doit autoriser les participants `admin` de l\'aventure (pas seulement `aventure.createur`).',
            }
        );
        track('invitations_aventures', inv.id, actors.bob.client);

        await expectAllowed(
            () => actors.bob.client.collection('invitations_aventures').delete(inv.id),
            {
                rule: 'invitations_aventures.deleteRule',
                feature: 'Annulation d\'une invitation par un participant `admin` (web/js/deck/slots.js:165, deck/invitations.js:95)',
                hint: 'invitations_aventures.deleteRule doit autoriser les participants `admin` / demandeur.',
            }
        );
    });

    test('decks.deleteRule + joueurs.deleteRule — Bob (`admin`) retire un héros sans compte (deck/slots.js:256-258)', async () => {
        await expectAllowed(
            () => actors.bob.client.collection('decks').delete(state.deckFantomeId),
            {
                rule: 'decks.deleteRule',
                feature: 'Suppression du deck d\'un héros retiré par un `admin` (web/js/deck/slots.js:257)',
                hint: 'decks.deleteRule doit autoriser les participants `admin` et le créateur de l\'aventure.',
            }
        );

        await expectAllowed(
            () => actors.bob.client.collection('joueurs').delete(state.joueurFantomeId),
            {
                rule: 'joueurs.deleteRule',
                feature: 'Retrait d\'un héros par un `admin` (web/js/deck/slots.js:258)',
                hint: 'joueurs.deleteRule doit autoriser les participants `admin` et le créateur de l\'aventure.',
            }
        );
    });
});

// ============================================================================
// 8. EXPULSION, DÉPART D'AVENTURE, SUPPRESSION D'AVENTURE ET SUPPRESSION DE COMPTE
// ============================================================================

describe('[FONCTIONNEL] Expulsion, Départ et Suppressions en cascade', () => {
    test('Expulsion en 2 temps par le créateur : réassignation joueur -> spectateur -> suppression participant (deck/participants.js)', async () => {
        // Étape 1 : Alice réassigne le joueur de Bob à Alice et passe Bob en spectateur
        await expectAllowed(
            () => actors.alice.client.collection('joueurs').update(state.joueurBobId, { utilisateur: actors.alice.record.id }),
            {
                rule: 'joueurs.updateRule',
                feature: 'Réassignation du héros au créateur lors de l\'expulsion (web/js/deck/participants.js:79)',
                hint: 'joueurs.updateRule doit autoriser `aventure.createur = @request.auth.id`.',
            }
        );

        await expectAllowed(
            () => actors.alice.client.collection('participants').update(state.participantBobId, { permission: 'spectateur' }),
            {
                rule: 'participants.updateRule',
                feature: 'Passage en spectateur lors de l\'expulsion (web/js/deck/participants.js:83)',
                hint: 'participants.updateRule doit autoriser `aventures.createur = @request.auth.id`.',
            }
        );

        // On vérifie en passant qu'un spectateur ne peut PLUS modifier le deck ni l'aventure (si sécurité activée)
        if (!ONLY_FUNCTIONAL) {
            await expectBlocked(
                () => actors.bob.client.collection('decks').update(state.deckAliceId, { cartes: ['HACK'] }),
                {
                    rule: 'decks.updateRule',
                    risk: 'Un participant passé en `spectateur` a pu modifier un deck !',
                }
            );
            await expectBlocked(
                () => actors.bob.client.collection('aventures').update(state.aventureAliceId, { foire: ['HACK', null, null] }),
                {
                    rule: 'aventures.updateRule',
                    risk: 'Un participant passé en `spectateur` a pu modifier la Foire de l\'aventure !',
                }
            );
        }

        // Étape 2 : Alice exclut définitivement le spectateur Bob
        await expectAllowed(
            () => actors.alice.client.collection('participants').delete(state.participantBobId),
            {
                rule: 'participants.deleteRule',
                feature: 'Exclusion définitive d\'un spectateur par le créateur (web/js/deck/participants.js:64)',
                hint: 'participants.deleteRule doit autoriser `aventures.createur = @request.auth.id`.',
            }
        );
    });

    test('Quitter une aventure par un invité : suppression de son deck, son joueur et son participant (accueil/aventures.js:152-158)', async () => {
        // Alice invite Charlie -> Charlie rejoint -> Charlie quitte
        const inv = await actors.alice.client.collection('invitations_aventures').create({
            aventure: state.aventureAliceId,
            demandeur: actors.alice.record.id,
            receveur: actors.charlie.record.id,
            emplacement: 4,
        });
        track('invitations_aventures', inv.id, actors.alice.client);

        const jCharlie = await actors.charlie.client.collection('joueurs').create({
            aventure: state.aventureAliceId,
            utilisateur: actors.charlie.record.id,
            nom_provisoire: 'Charlie Quitte',
            emplacement: 4,
        });
        track('joueurs', jCharlie.id, actors.charlie.client);

        const dCharlie = await actors.charlie.client.collection('decks').create({
            joueur: jCharlie.id,
            cartes: DECK_BASE_1,
        });
        track('decks', dCharlie.id, actors.charlie.client);

        const pCharlie = await actors.charlie.client.collection('participants').create({
            aventures: state.aventureAliceId,
            utilisateur: actors.charlie.record.id,
            permission: 'deck',
        });
        track('participants', pCharlie.id, actors.charlie.client);

        await actors.charlie.client.collection('invitations_aventures').delete(inv.id);

        // Charlie clique sur "Quitter l'aventure"
        await expectAllowed(
            () => actors.charlie.client.collection('decks').delete(dCharlie.id),
            {
                rule: 'decks.deleteRule',
                feature: 'Suppression de son propre deck en quittant une aventure (web/js/accueil/aventures.js:154)',
                hint: 'decks.deleteRule doit autoriser le propriétaire du joueur (`joueur.utilisateur = @request.auth.id`).',
            }
        );

        await expectAllowed(
            () => actors.charlie.client.collection('joueurs').delete(jCharlie.id),
            {
                rule: 'joueurs.deleteRule',
                feature: 'Suppression de son propre joueur en quittant une aventure (web/js/accueil/aventures.js:155)',
                hint: 'joueurs.deleteRule doit autoriser `utilisateur = @request.auth.id`.',
            }
        );

        await expectAllowed(
            () => actors.charlie.client.collection('participants').delete(pCharlie.id),
            {
                rule: 'participants.deleteRule',
                feature: 'Suppression de sa propre ligne `participants` en quittant une aventure (web/js/accueil/aventures.js:158)',
                hint: 'participants.deleteRule doit autoriser `utilisateur = @request.auth.id` (en plus de `aventures.createur = @request.auth.id`).',
            }
        );
    });

    test('Suppression de compte : réassignation de son joueur au créateur + suppression de son `users` (accueil/compte.js:63-78)', async () => {
        // Alice invite Eve -> Eve rejoint -> Eve supprime son compte
        const inv = await actors.alice.client.collection('invitations_aventures').create({
            aventure: state.aventureAliceId,
            demandeur: actors.alice.record.id,
            receveur: actors.eve.record.id,
            emplacement: 4,
        });
        track('invitations_aventures', inv.id, actors.alice.client);

        const jEve = await actors.eve.client.collection('joueurs').create({
            aventure: state.aventureAliceId,
            utilisateur: actors.eve.record.id,
            nom_provisoire: 'Eve Compte',
            emplacement: 4,
        });
        track('joueurs', jEve.id, actors.alice.client);

        const pEve = await actors.eve.client.collection('participants').create({
            aventures: state.aventureAliceId,
            utilisateur: actors.eve.record.id,
            permission: 'deck',
        });
        track('participants', pEve.id, actors.eve.client);

        await actors.eve.client.collection('invitations_aventures').delete(inv.id);

        // Séquence de accueil/compte.js
        await expectAllowed(
            () => actors.eve.client.collection('joueurs').update(jEve.id, { utilisateur: actors.alice.record.id }),
            {
                rule: 'joueurs.updateRule',
                feature: 'Transfert de son héros au créateur lors de la suppression de compte (web/js/accueil/compte.js:66)',
                hint: 'joueurs.updateRule doit autoriser `utilisateur = @request.auth.id` même si `@request.body.utilisateur` change vers `aventure.createur`.',
            }
        );

        await expectAllowed(
            () => actors.eve.client.collection('participants').delete(pEve.id),
            {
                rule: 'participants.deleteRule',
                feature: 'Suppression de sa participation lors de la suppression de compte (web/js/accueil/compte.js:73)',
                hint: 'participants.deleteRule doit autoriser `utilisateur = @request.auth.id`.',
            }
        );

        await expectAllowed(
            () => actors.eve.client.collection('users').delete(actors.eve.record.id),
            {
                rule: 'users.deleteRule',
                feature: 'Suppression de son propre compte utilisateur (web/js/accueil/compte.js:78)',
                hint: 'users.deleteRule doit autoriser `id = @request.auth.id`.',
            }
        );
    });

    test('Suppression complète d\'aventure par le créateur (accueil/aventures.js:137-143)', async () => {
        // On crée une aventure dédiée pour ne pas casser les tests de sécurité qui suivent sur state.aventureAliceId
        const avTmp = await actors.alice.client.collection('aventures').create({
            titre: `Av Del ${RUN_ID}`,
            createur: actors.alice.record.id,
        });
        track('aventures', avTmp.id, actors.alice.client);

        const jTmp = await actors.alice.client.collection('joueurs').create({
            aventure: avTmp.id,
            utilisateur: actors.alice.record.id,
            nom_provisoire: 'Héros Del',
            emplacement: 1,
        });
        track('joueurs', jTmp.id, actors.alice.client);

        const dTmp = await actors.alice.client.collection('decks').create({
            joueur: jTmp.id,
            cartes: DECK_BASE_1,
        });
        track('decks', dTmp.id, actors.alice.client);

        await expectAllowed(
            () => actors.alice.client.collection('decks').delete(dTmp.id),
            {
                rule: 'decks.deleteRule',
                feature: 'Suppression des decks lors de la suppression d\'aventure (web/js/accueil/aventures.js:140)',
                hint: 'decks.deleteRule doit autoriser `joueur.aventure.createur = @request.auth.id`.',
            }
        );

        await expectAllowed(
            () => actors.alice.client.collection('joueurs').delete(jTmp.id),
            {
                rule: 'joueurs.deleteRule',
                feature: 'Suppression des joueurs lors de la suppression d\'aventure (web/js/accueil/aventures.js:141)',
                hint: 'joueurs.deleteRule doit autoriser `aventure.createur = @request.auth.id`.',
            }
        );

        await expectAllowed(
            () => actors.alice.client.collection('aventures').delete(avTmp.id),
            {
                rule: 'aventures.deleteRule',
                feature: 'Suppression de l\'aventure par son créateur (web/js/accueil/aventures.js:143)',
                hint: 'aventures.deleteRule doit autoriser `createur = @request.auth.id`.',
            }
        );
    });
});

// ============================================================================
// 9. COLLECTION `maledictions` (Grimoire des bugs)
// ============================================================================

describe('[FONCTIONNEL] Collection `maledictions` (bugs.js)', () => {
    test('maledictions.listRule — Lecture publique (anonyme) et authentifiée du grimoire (bugs.js:43)', async () => {
        await expectAllowed(
            () => anon.collection('maledictions').getFullList({ sort: '-created' }),
            {
                rule: 'maledictions.listRule',
                feature: 'Affichage des bugs sur bugs.html sans être connecté (web/js/bugs.js:43)',
                hint: 'Si bugs.html doit rester lisible sans connexion, maledictions.listRule doit être "" (sinon `@request.auth.id != ""`).',
            }
        );
    });

    test('maledictions.createRule — Signalement d\'un bug par un utilisateur connecté (bugs.js:18)', { skip: SKIP_BUG_CREATE }, async () => {
        const bug = await expectAllowed(
            () =>
                actors.alice.client.collection('maledictions').create({
                    titre: `[TEST ${RUN_ID}] Vérification API Rules`,
                    description: 'Enregistrement temporaire généré par api-rules.test.mjs.',
                    auteur: actors.alice.username,
                    resolu: false,
                }),
            {
                rule: 'maledictions.createRule',
                feature: 'Envoi d\'un rapport de bug connecté (web/js/bugs.js:18)',
                hint: 'maledictions.createRule doit autoriser au moins `@request.auth.id != ""`.',
            }
        );
        state.bugId = bug.id;
        track('maledictions', bug.id, state.hasBoxbow ? boxbow : superuser);
    });

    test('maledictions.updateRule & deleteRule — Modération par Boxbow (bugs.js:166,179,194)', { skip: SKIP_BUG_CREATE || !PB_BOXBOW_EMAIL }, async () => {
        assert.ok(state.bugId, 'Aucun bug de test créé.');

        await expectAllowed(
            () => boxbow.collection('maledictions').update(state.bugId, { reponse: 'Vu par Boxbow', resolu: true }),
            {
                rule: 'maledictions.updateRule',
                feature: 'Réponse et résolution de bug par Boxbow (web/js/bugs.js:166,179)',
                hint: 'maledictions.updateRule doit autoriser `@request.auth.name = "Boxbow"` (ou le superuser).',
            }
        );

        await expectAllowed(
            () => boxbow.collection('maledictions').delete(state.bugId),
            {
                rule: 'maledictions.deleteRule',
                feature: 'Suppression de bug par Boxbow (web/js/bugs.js:194)',
                hint: 'maledictions.deleteRule doit autoriser `@request.auth.name = "Boxbow"` (ou le superuser).',
            }
        );
        state.bugId = null;
    });
});

// ============================================================================
// 10. TESTS DE SÉCURITÉ (GARDE-FOUS CONTRE UN ALLÈGEMENT EXCESSIF)
// ============================================================================

describe('[SÉCURITÉ] Garde-fous — Accès illégitimes devant rester bloqués', { skip: ONLY_FUNCTIONAL }, () => {
    test('Anonyme ne peut pas lister `aventures`, `joueurs`, `decks`, `participants`, `amis`, `invitations_aventures`', async () => {
        for (const col of ['aventures', 'joueurs', 'decks', 'participants', 'amis', 'invitations_aventures']) {
            await expectBlocked(
                () => anon.collection(col).getFullList(),
                {
                    rule: `${col}.listRule`,
                    risk: `Un utilisateur ANONYME peut lire la collection \`${col}\` !`,
                    checkEmptyList: true,
                }
            );
        }
    });

    test('Anonyme ne peut pas obtenir les adresses e-mail dans `users`', async () => {
        try {
            const items = await anon.collection('users').getFullList();
            const exposedEmail = items.find((u) => Boolean(u.email));
            assert.equal(
                exposedEmail,
                undefined,
                `⚠️  FAILLE DE SÉCURITÉ : Un utilisateur ANONYME voit l'adresse e-mail d'un compte \`users\` ! Vérifiez users.listRule (doit exiger @request.auth.id != "") et emailVisibility.`
            );
        } catch (err) {
            // Un 403/401 est le comportement le plus sûr !
            if (!(err instanceof PocketBaseError && [401, 403].includes(err.status))) {
                throw err;
            }
        }
    });

    test('Tiers (Diana) ne peut pas lire ni modifier l\'aventure, les joueurs, les decks ou les participants d\'Alice', async () => {
        await expectBlocked(
            () => actors.diana.client.collection('aventures').getOne(state.aventureAliceId),
            { rule: 'aventures.viewRule', risk: 'Diana (tiers) peut lire l\'aventure d\'Alice !' }
        );
        await expectBlocked(
            () => actors.diana.client.collection('aventures').update(state.aventureAliceId, { titre: 'Hacked' }),
            { rule: 'aventures.updateRule', risk: 'Diana (tiers) peut modifier l\'aventure d\'Alice !' }
        );
        await expectBlocked(
            () => actors.diana.client.collection('aventures').delete(state.aventureAliceId),
            { rule: 'aventures.deleteRule', risk: 'Diana (tiers) peut supprimer l\'aventure d\'Alice !' }
        );
        await expectBlocked(
            () => actors.diana.client.collection('joueurs').update(state.joueurAliceId, { nom_provisoire: 'Hacked' }),
            { rule: 'joueurs.updateRule', risk: 'Diana (tiers) peut modifier le joueur d\'Alice !' }
        );
        await expectBlocked(
            () => actors.diana.client.collection('decks').update(state.deckAliceId, { cartes: ['HACK'] }),
            { rule: 'decks.updateRule', risk: 'Diana (tiers) peut modifier le deck d\'Alice !' }
        );
        await expectBlocked(
            () => actors.diana.client.collection('participants').update(state.participantAliceId, { permission: 'spectateur' }),
            { rule: 'participants.updateRule', risk: 'Diana (tiers) peut modifier les droits des participants d\'Alice !' }
        );
    });

    test('Tiers (Diana) ne peut pas voir ni supprimer l\'amitié entre Alice et Bob', async () => {
        await expectBlocked(
            () => actors.diana.client.collection('amis').getOne(state.amitieAliceBobId),
            { rule: 'amis.viewRule', risk: 'Diana (tiers) peut consulter l\'amitié entre Alice et Bob !' }
        );
        await expectBlocked(
            () => actors.diana.client.collection('amis').delete(state.amitieAliceBobId),
            { rule: 'amis.deleteRule', risk: 'Diana (tiers) peut supprimer l\'amitié entre Alice et Bob !' }
        );
    });

    test('Non-modérateur (Diana) et Anonyme ne peuvent pas modifier ni supprimer un bug dans `maledictions`', { skip: SKIP_BUG_CREATE }, async () => {
        const bug = await actors.alice.client.collection('maledictions').create({
            titre: `[TEST SEC ${RUN_ID}] Vérification modération`,
            description: 'Enregistrement temporaire pour tester updateRule/deleteRule.',
            auteur: actors.alice.username,
            resolu: false,
        });
        track('maledictions', bug.id, state.hasBoxbow ? boxbow : superuser);

        await expectBlocked(
            () => anon.collection('maledictions').update(bug.id, { reponse: 'Spoof', resolu: true }),
            { rule: 'maledictions.updateRule', risk: 'Un ANONYME peut modifier une malédiction (réponse/résolu) !' }
        );
        await expectBlocked(
            () => actors.diana.client.collection('maledictions').update(bug.id, { reponse: 'Spoof', resolu: true }),
            { rule: 'maledictions.updateRule', risk: 'Un utilisateur non-Boxbow peut modifier une malédiction !' }
        );
        await expectBlocked(
            () => actors.diana.client.collection('maledictions').delete(bug.id),
            { rule: 'maledictions.deleteRule', risk: 'Un utilisateur non-Boxbow peut supprimer une malédiction !' }
        );
    });
});
