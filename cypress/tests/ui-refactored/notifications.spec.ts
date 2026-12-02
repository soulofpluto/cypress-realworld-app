import { isMobile } from "../../support/utils";
import { Transaction } from "../../../src/models";

// TCC – versão refatorada (cenário refactored).
// Antes: os usuários A, B e C eram users[0..2] do seed, a transação era "a primeira
// de B" no arquivo e as asserções esperavam 9 notificações (8 do seed + 1).
// Agora: cada teste cria os próprios usuários e a própria transação via API, então
// os valores esperados decorrem apenas do que o teste fez (Mystery Guest removido).

type NotificationsCtx = {
  userA: Cypress.TestUser;
  userB: Cypress.TestUser;
  userC: Cypress.TestUser;
  transactionBtoA: Transaction;
};

const switchTo = (user: Cypress.TestUser) => {
  cy.logoutByXstate();
  cy.loginByXstate(user.username, user.password);
  if (isMobile()) {
    cy.getBySel("sidenav-toggle").click();
    cy.getBySel("sidenav-username").contains(user.username);
    cy.getBySel("sidenav-toggle").click({ force: true });
  } else {
    cy.getBySel("sidenav-username").contains(user.username);
  }
};

describe("Notifications", function () {
  const ctx = {} as NotificationsCtx;

  beforeEach(function () {
    cy.resetState();

    cy.intercept("GET", "/notifications*").as("getNotifications");
    cy.intercept("POST", "/transactions").as("createTransaction");
    cy.intercept("PATCH", "/notifications/*").as("updateNotification");
    cy.intercept("POST", "/comments/*").as("postComment");

    // Arrange explícito: três usuários novos e um pagamento de B para A.
    // Estado inicial conhecido: A tem 1 notificação (pagamento recebido); B e C, nenhuma.
    cy.createTestUser("A").then((user) => (ctx.userA = user));
    cy.createTestUser("B").then((user) => (ctx.userB = user));
    cy.createTestUser("C").then((user) => (ctx.userC = user));
    cy.then(() =>
      cy
        .createTransactionByApi(ctx.userB, ctx.userA, {
          transactionType: "payment",
          amount: 25,
          description: "Transação do teste",
        })
        .then((transaction) => (ctx.transactionBtoA = transaction))
    );
  });

  describe("notifications from user interactions", function () {
    it("User A likes a transaction of User B; User B gets notification that User A liked transaction ", function () {
      cy.loginByXstate(ctx.userA.username, ctx.userA.password);
      cy.wait("@getNotifications");

      cy.visit(`/transaction/${ctx.transactionBtoA.id}`);

      cy.log("🚩 Renders the notifications badge with count");
      cy.wait("@getNotifications")
        .its("response.body.results.length")
        .then((notificationCount) => {
          cy.getBySel("nav-top-notifications-count").should("have.text", `${notificationCount}`);
        });

      const likesCountSelector = "[data-test*=transaction-like-count]";
      cy.contains(likesCountSelector, 0);
      cy.getBySelLike("like-button").click();
      cy.getBySelLike("like-button").should("be.disabled");
      cy.contains(likesCountSelector, 1);

      switchTo(ctx.userB);

      cy.visit("/notifications");
      cy.wait("@getNotifications");

      // B não tinha notificações: a única é a curtida de A.
      cy.getBySelLike("notification-list-item")
        .should("have.length", 1)
        .first()
        .should("contain", ctx.userA.firstName)
        .and("contain", "liked");

      cy.log("🚩 Marks notification as read");
      cy.getBySelLike("notification-mark-read").first().click({ force: true });
      cy.wait("@updateNotification");

      cy.getBySelLike("notification-list-item").should("not.exist");
    });

    it("User C likes a transaction between User A and User B; User A and User B get notifications that User C liked transaction", function () {
      cy.loginByXstate(ctx.userC.username, ctx.userC.password);

      cy.visit(`/transaction/${ctx.transactionBtoA.id}`);

      const likesCountSelector = "[data-test*=transaction-like-count]";
      cy.contains(likesCountSelector, 0);
      cy.getBySelLike("like-button").click();
      cy.getBySelLike("like-button").should("be.disabled");
      cy.contains(likesCountSelector, 1);

      switchTo(ctx.userA);
      cy.getBySelLike("notifications-link").click();
      cy.wait("@getNotifications");
      cy.location("pathname").should("equal", "/notifications");

      // A: pagamento recebido (Arrange) + curtida de C.
      cy.getBySelLike("notification-list-item")
        .should("have.length", 2)
        .first()
        .should("contain", ctx.userC.firstName)
        .and("contain", "liked");

      switchTo(ctx.userB);
      cy.getBySelLike("notifications-link").click();
      cy.wait("@getNotifications");

      cy.getBySelLike("notification-list-item")
        .should("have.length", 1)
        .first()
        .should("contain", ctx.userC.firstName)
        .and("contain", "liked");
    });

    it("User A comments on a transaction of User B; User B gets notification that User A commented on their transaction", function () {
      cy.loginByXstate(ctx.userA.username, ctx.userA.password);

      cy.visit(`/transaction/${ctx.transactionBtoA.id}`);

      cy.getBySelLike("comment-input").type("Thank You{enter}");
      cy.wait("@postComment");

      switchTo(ctx.userB);
      cy.getBySelLike("notifications-link").click();
      cy.wait("@getNotifications");

      cy.getBySelLike("notification-list-item")
        .should("have.length", 1)
        .first()
        .should("contain", ctx.userA.firstName)
        .and("contain", "commented");
    });

    it("User C comments on a transaction between User A and User B; User A and B get notifications that User C commented on their transaction", function () {
      cy.loginByXstate(ctx.userC.username, ctx.userC.password);

      cy.visit(`/transaction/${ctx.transactionBtoA.id}`);

      cy.getBySelLike("comment-input").type("Thank You{enter}");
      cy.wait("@postComment");

      switchTo(ctx.userA);
      cy.getBySelLike("notifications-link").click();
      cy.wait("@getNotifications");

      cy.getBySelLike("notification-list-item")
        .should("have.length", 2)
        .first()
        .should("contain", ctx.userC.firstName)
        .and("contain", "commented");

      switchTo(ctx.userB);
      cy.getBySelLike("notifications-link").click();
      cy.wait("@getNotifications");

      cy.getBySelLike("notification-list-item")
        .should("have.length", 1)
        .first()
        .should("contain", ctx.userC.firstName)
        .and("contain", "commented");
    });

    it("User A sends a payment to User B", function () {
      cy.loginByXstate(ctx.userA.username, ctx.userA.password);

      cy.getBySelLike("new-transaction").click();
      cy.createTransaction({
        transactionType: "payment",
        amount: 30,
        description: "🍕Pizza",
        sender: ctx.userA,
        receiver: ctx.userB,
      });
      cy.wait("@createTransaction");

      switchTo(ctx.userB);
      cy.getBySelLike("notifications-link").click();

      cy.getBySelLike("notification-list-item")
        .should("have.length", 1)
        .first()
        .should("contain", ctx.userB.firstName)
        .and("contain", "received payment");
    });

    it("User A sends a payment request to User C", function () {
      cy.loginByXstate(ctx.userA.username, ctx.userA.password);

      cy.getBySelLike("new-transaction").click();
      cy.createTransaction({
        transactionType: "request",
        amount: 300,
        description: "🛫🛬 Airfare",
        sender: ctx.userA,
        receiver: ctx.userC,
      });
      cy.wait("@createTransaction");

      switchTo(ctx.userC);
      cy.getBySelLike("notifications-link").click();

      cy.getBySelLike("notification-list-item")
        .should("have.length", 1)
        .first()
        .should("contain", ctx.userA.firstName)
        .and("contain", "requested payment");
    });
  });

  it("renders an empty notifications state", function () {
    cy.intercept("GET", "/notifications", []).as("notifications");

    cy.loginByXstate(ctx.userA.username, ctx.userA.password);

    if (isMobile()) {
      cy.getBySel("sidenav-toggle").click();
    }
    cy.getBySel("sidenav-notifications").click();
    cy.location("pathname").should("equal", "/notifications");
    cy.getBySel("notification-list").should("not.exist");
    cy.getBySel("empty-list-header").should("contain", "No Notifications");
  });
});
