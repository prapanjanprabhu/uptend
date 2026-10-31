from sqlalchemy import select

from app.db.models.user import User
from app.repositories.base import BaseRepository


class UserRepository(BaseRepository[User]):
    model = User

    def get_by_username(self, username: str) -> User | None:
        stmt = select(User).where(User.username == username)
        return self.session.scalars(stmt).first()

    def get_by_email(self, email: str) -> User | None:
        stmt = select(User).where(User.email == email)
        return self.session.scalars(stmt).first()

    def get_by_login(self, identifier: str) -> User | None:
        """Sign-in accepts either the username or the email address."""
        identifier = identifier.strip().lower()
        user = self.get_by_username(identifier)
        if user is None and "@" in identifier:
            user = self.get_by_email(identifier)
        return user
