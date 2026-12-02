const formBug = document.getElementById('form-bug');
const listeBugsEl = document.getElementById('liste-bugs');

// 1. Envoyer un nouveau bug
if (formBug) {
    if (!pb.authStore.isValid) {
        const bouton = formBug.querySelector('button');
        if (bouton) {
            bouton.disabled = true;
            bouton.innerText = "Connexion requise pour signaler un bug";
        }
    }

    formBug.addEventListener('submit', async (e) => {
        e.preventDefault();

        if (!pb.authStore.isValid) {
            alert("Vous devez être connecté pour inscrire une malédiction dans le grimoire.");
            return;
        }
        
        const titre = document.getElementById('bug-titre').value.trim();
        const description = document.getElementById('bug-desc').value.trim();
        const nomJoueur = pb.authStore.model?.username || pb.authStore.model?.name || 'Aventurier Anonyme';

        try {
            const bouton = formBug.querySelector('button');
            bouton.disabled = true;
            bouton.innerText = "Inscription...";

            await pb.collection('maledictions').create({
                titre: titre,
                description: description,
                auteur: nomJoueur,
                resolu: false // Par défaut, le problème est "En cours"
            });
            document.getElementById('bug-titre').value = '';
            document.getElementById('bug-desc').value = '';
            
            bouton.innerText = "Inscrire dans le Grimoire";
            bouton.disabled = false;
            
            alert("Merci ! Le problème a été noté, j'y jetterai un œil dès que possible.");
            chargerBugs();

        } catch (err) {
            console.error(err);
            alert("Erreur. La base de données refuse d'écrire la malédiction.");
        }
    });
}

// 2. Afficher la liste des bugs
async function chargerBugs() {
    try {
        const anomalies = await pb.collection('maledictions').getFullList({
            sort: '-created',
        });

        listeBugsEl.innerHTML = '';

        if (anomalies.length === 0) {
            listeBugsEl.innerHTML = '<p style="text-align: center; color: #2e8b57; font-style: italic;">Le grimoire est vide. Tout semble fonctionner parfaitement... pour l\'instant !</p>';
            return;
        }

        // VÉRIFICATION DE L'IDENTITÉ : Est-ce que le joueur connecté est Boxbow ?
        const estAdmin = pb.authStore.isValid && (pb.authStore.model.username === 'Boxbow' || pb.authStore.model.name === 'Boxbow');

        anomalies.forEach(bug => {
            const div = document.createElement('div');
            div.className = 'bug-card';
            
            // Gestion des couleurs si résolu
            if (bug.resolu) {
                div.style.backgroundColor = 'rgba(46, 139, 87, 0.15)';
                div.style.borderLeft = '4px solid #2e8b57';
            }

            // En-tête : titre + auteur
            const headerDiv = document.createElement('div');
            headerDiv.style.cssText = 'display: flex; justify-content: space-between; align-items: baseline;';

            const titreEl = document.createElement('strong');
            titreEl.style.cssText = "font-family: 'Cinzel', serif; font-size: 1.1rem;" + (bug.resolu ? ' text-decoration: line-through; opacity: 0.6;' : '');
            titreEl.textContent = bug.titre || '';

            const auteurEl = document.createElement('small');
            auteurEl.style.color = '#666';
            auteurEl.textContent = 'Par ' + (bug.auteur || 'Aventurier Anonyme');

            headerDiv.appendChild(titreEl);
            headerDiv.appendChild(auteurEl);
            div.appendChild(headerDiv);

            // Description
            const descEl = document.createElement('p');
            descEl.style.cssText = "font-size: 0.85rem; margin-top: 0.5rem; margin-bottom: 0; white-space: pre-wrap; font-family: 'Special Elite', monospace;";
            descEl.textContent = bug.description || '';
            div.appendChild(descEl);

            // Affichage de la réponse
            if (bug.reponse) {
                const reponseDiv = document.createElement('div');
                reponseDiv.style.cssText = 'margin-top: 1rem; padding: 0.6rem; background: rgba(0, 0, 0, 0.05); border-left: 3px solid #b8860b; border-radius: 0 3px 3px 0;';

                const reponseLabel = document.createElement('strong');
                reponseLabel.style.cssText = "font-size: 0.8rem; color: #b8860b; font-family: 'Cinzel', serif;";
                reponseLabel.textContent = 'Réponse du Développeur :';

                const reponseTexte = document.createElement('p');
                reponseTexte.style.cssText = 'font-size: 0.85rem; margin: 0.3rem 0 0 0; white-space: pre-wrap;';
                reponseTexte.textContent = bug.reponse;

                reponseDiv.appendChild(reponseLabel);
                reponseDiv.appendChild(reponseTexte);
                div.appendChild(reponseDiv);
            }

            // Pied de carte : boutons admin (Boxbow) + date
            const footerDiv = document.createElement('div');
            footerDiv.style.cssText = 'display: flex; justify-content: space-between; align-items: center; margin-top: 1rem; border-top: 1px dashed var(--encre-noire); padding-top: 0.6rem;';

            if (estAdmin) {
                const boutonsDiv = document.createElement('div');
                boutonsDiv.style.cssText = 'display: flex; gap: 0.5rem; flex-wrap: wrap;';

                const btnRepondre = document.createElement('button');
                btnRepondre.type = 'button';
                btnRepondre.className = 'btn-action';
                btnRepondre.style.cssText = 'padding: 0.2rem 0.6rem; font-size: 0.75rem; width: auto;';
                btnRepondre.textContent = '💬 Répondre';
                btnRepondre.addEventListener('click', () => window.repondreBug(bug.id));

                const btnResolu = document.createElement('button');
                btnResolu.type = 'button';
                btnResolu.className = 'btn-action' + (bug.resolu ? ' btn-danger' : '');
                btnResolu.style.cssText = 'padding: 0.2rem 0.6rem; font-size: 0.75rem; width: auto;' + (!bug.resolu ? ' background-color: #2e8b57; border-color: #2e8b57;' : '');
                btnResolu.textContent = bug.resolu ? '❌ Rouvrir le ticket' : '✔ Marquer comme terminé';
                btnResolu.addEventListener('click', () => window.toggleBugResolu(bug.id, Boolean(bug.resolu)));

                const btnSupprimer = document.createElement('button');
                btnSupprimer.type = 'button';
                btnSupprimer.className = 'btn-action btn-danger';
                btnSupprimer.style.cssText = 'padding: 0.2rem 0.6rem; font-size: 0.75rem; width: auto;';
                btnSupprimer.textContent = '🗑️ Supprimer';
                btnSupprimer.addEventListener('click', () => window.supprimerBug(bug.id));

                boutonsDiv.appendChild(btnRepondre);
                boutonsDiv.appendChild(btnResolu);
                boutonsDiv.appendChild(btnSupprimer);
                footerDiv.appendChild(boutonsDiv);
            }

            const dateDiv = document.createElement('div');
            dateDiv.style.cssText = 'font-size: 0.7rem; color: #888; text-align: right; margin-left: auto;';
            dateDiv.textContent = 'Signalé le ' + new Date(bug.created).toLocaleDateString('fr-FR');
            footerDiv.appendChild(dateDiv);

            div.appendChild(footerDiv);
            listeBugsEl.appendChild(div);
        });

    } catch (err) {
        console.error(err);
        listeBugsEl.innerHTML = '<p style="color: red; text-align: center;">Impossible de lire le grimoire.</p>';
    }
}

// 3. Actions sur les bugs (avec double sécurité)
window.repondreBug = async function(id) {
    const estAdmin = pb.authStore.isValid && (pb.authStore.model.username === 'Boxbow' || pb.authStore.model.name === 'Boxbow');
    if (!estAdmin) return;

    const reponse = prompt("Entrez votre réponse (elle sera visible par tout le monde) :");
    if (reponse === null) return;

    try {
        await pb.collection('maledictions').update(id, { reponse: reponse.trim() });
        chargerBugs();
    } catch (err) {
        console.error(err);
        alert("Erreur lors de la réponse.");
    }
}

window.toggleBugResolu = async function(id, etatActuel) {
    const estAdmin = pb.authStore.isValid && (pb.authStore.model.username === 'Boxbow' || pb.authStore.model.name === 'Boxbow');
    if (!estAdmin) return;

    try {
        await pb.collection('maledictions').update(id, { resolu: !etatActuel });
        chargerBugs();
    } catch (err) {
        console.error(err);
        alert("Erreur lors du changement d'état.");
    }
}

window.supprimerBug = async function(id) {
    const estAdmin = pb.authStore.isValid && (pb.authStore.model.username === 'Boxbow' || pb.authStore.model.name === 'Boxbow');
    if (!estAdmin) return;

    if (!confirm("Es-tu sûr de vouloir purger ce bug définitivement du grimoire ?")) return;

    try {
        await pb.collection('maledictions').delete(id);
        chargerBugs();
    } catch (err) {
        console.error(err);
        alert("Erreur lors de la suppression. As-tu bien débloqué la règle 'Delete' dans PocketBase ?");
    }
}

chargerBugs();