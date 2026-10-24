import importlib
import inspect
import pkgutil

import myhernes.providers as providers
from myhernes.providers.base import ChatProvider


# providers/registry.py

import importlib
import inspect
import pkgutil

from myhernes.providers.base import ChatProvider
import myhernes.providers as providers


def get_provider(provider_name: str):

    for _, module_name, _ in pkgutil.iter_modules(providers.__path__):

        module = importlib.import_module(
            f"providers.{module_name}"
        )

        for _, cls in inspect.getmembers(module, inspect.isclass):

            if (
                issubclass(cls, ChatProvider)
                and cls is not ChatProvider
                and getattr(cls, "name", None) == provider_name
            ):
                return cls

    raise ValueError(
        f"Provider '{provider_name}' not found"
    )